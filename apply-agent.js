#!/usr/bin/env node
/**
 * apply-agent.js
 * 用 Claude Code subagent + Playwright MCP 自动填写职位申请表
 * 用法: node apply-agent.js
 */

require("/Users/qiongran.h/resume-auto/dashboard/node_modules/dotenv").config({
  path: "/Users/qiongran.h/resume-auto/.env.local",
});
const { Client } = require("/Users/qiongran.h/resume-auto/dashboard/node_modules/@notionhq/client");
const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");

const notion = new Client({ auth: process.env.NOTION_API_KEY });
const DATABASE_ID = process.env.NOTION_DATABASE_ID;
const RESUME_PATH = path.join(__dirname, "v1 (6).pdf");

const PROFILE = {
  name: "Rebecca Huang",
  email: "qiongran.huang@gmail.com",
  phone: "412-721-0459",
  linkedin: "https://linkedin.com/in/rebeccahuang",
  portfolio: "https://rebeccahuang.design",
  sponsorship_required: true,
  disability: "No",
  veteran: "No",
  location: "Open to relocate",
  work_auth: "H1B Sponsorship Required",
};

// ── 用 Claude Code subagent 填写申请 ────────────────────────────
function fillApplication(job) {
  const { title, company, url } = job;
  console.log(`\n🚀 开始填写: ${title} @ ${company}`);
  console.log(`   URL: ${url}\n`);

  const prompt = `
你的任务是帮 Rebecca Huang 填写一份职位申请表。

职位信息：
- 职位: ${title}
- 公司: ${company}
- 申请链接: ${url}

Rebecca 的个人信息：
- 姓名: ${PROFILE.name}
- 邮箱: ${PROFILE.email}
- 电话: ${PROFILE.phone}
- LinkedIn: ${PROFILE.linkedin}
- 作品集/Portfolio: ${PROFILE.portfolio}
- 需要 H1B Sponsorship: 是
- Disability: No
- Veteran: No
- 可接受 Remote，愿意搬迁
- 简历路径: ${RESUME_PATH}

操作步骤：
1. 用 Playwright 打开申请链接
2. 分析页面，找到申请表单
3. 逐一填写所有必填字段
4. 如果需要登录，停下来并告诉用户"需要登录 [平台名称]"
5. 如果需要上传简历，上传 ${RESUME_PATH}
6. 填写完所有字段后，停下来告诉用户"表单已填写完毕，请检查后手动提交"
7. 不要自动点击提交按钮

注意：
- LinkedIn Easy Apply 按步骤填写每一页
- Greenhouse/Lever/Workday 等 ATS 按该平台格式填写
- open-ended question 可以根据 Rebecca 的背景（Product/UX Designer，曾就职于科技公司）简短回答
`.trim();

  return new Promise((resolve) => {
    const proc = spawn(
      "claude",
      [
        "--print",
        "--dangerously-skip-permissions",
        "--allowedTools",
        "mcp__chrome__*",
      ],
      {
        cwd: __dirname,
        stdio: ["pipe", "pipe", "pipe"],
      }
    );

    proc.stdin.write(prompt);
    proc.stdin.end();

    proc.stdout.on("data", (d) => process.stdout.write(d));
    proc.stderr.on("data", (d) => process.stderr.write(d));
    proc.on("close", () => resolve());
  });
}

// ── 从 Notion 获取 Ready to Apply 的 jobs ───────────────────────
async function getReadyJobs() {
  const res = await notion.databases.query({
    database_id: DATABASE_ID,
    filter: { property: "Status", select: { equals: "Ready to Apply" } },
  });

  return res.results.map((page) => ({
    id: page.id,
    title:
      page.properties?.Role?.rich_text?.[0]?.text?.content ||
      page.properties?.Title?.title?.[0]?.text?.content ||
      "Unknown",
    company: page.properties?.Company?.rich_text?.[0]?.text?.content || "",
    url: page.properties?.URL?.url || "",
  }));
}

// ── 更新 Notion 状态 ────────────────────────────────────────────
async function markApplied(pageId) {
  await notion.pages.update({
    page_id: pageId,
    properties: { Status: { select: { name: "Applied" } } },
  });
}

// ── 工具函数 ────────────────────────────────────────────────────
function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); resolve(answer); });
  });
}

// ── 入口 ────────────────────────────────────────────────────────
async function main() {
  console.log("🔍 获取 Ready to Apply 的职位...");
  const jobs = await getReadyJobs();

  if (jobs.length === 0) {
    console.log("没有待投递的职位。请在 Dashboard 勾选并点 Apply Selected。");
    return;
  }

  console.log(`\n找到 ${jobs.length} 个待投递职位:`);
  jobs.forEach((j, i) => console.log(`  ${i + 1}. ${j.title} @ ${j.company}`));

  const answer = await prompt("\n开始自动投递？(y/n): ");
  if (answer.toLowerCase() !== "y") return;

  for (const job of jobs) {
    if (!job.url) {
      console.log(`⚠️  ${job.title} 没有 URL，跳过`);
      continue;
    }

    await fillApplication(job);

    const submitted = await prompt("\n这个申请提交了吗？(y/n): ");
    if (submitted.toLowerCase() === "y") {
      await markApplied(job.id);
      console.log(`✅ 已标记为 Applied: ${job.title} @ ${job.company}`);
    }

    if (jobs.indexOf(job) < jobs.length - 1) {
      const next = await prompt("继续下一个？(y/n): ");
      if (next.toLowerCase() !== "y") break;
    }
  }

  console.log("\n🎉 全部完成！");
}

main().catch(console.error);
