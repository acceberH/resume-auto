import { NextRequest, NextResponse } from "next/server";
import { markReadyToApply } from "@/lib/notion";
import { exec } from "child_process";

export async function POST(req: NextRequest) {
  const { ids } = await req.json();
  await markReadyToApply(ids);

  // 自动在新 Terminal 窗口启动 apply-agent
  const nodePath = "/opt/homebrew/opt/node@20/bin/node";
  const script = `cd /Users/qiongran.h/resume-auto && ${nodePath} apply-agent.js`;
  exec(
    `osascript -e 'tell application "Terminal" to do script "${script}"'`,
    (err, stdout, stderr) => {
      if (err) console.error("[apply] osascript error:", err.message);
      else console.log("[apply] Terminal launched");
    }
  );

  return NextResponse.json({ ok: true, count: ids.length });
}
