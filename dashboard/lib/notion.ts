import { Client } from "@notionhq/client";

export function todayPST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
}

export const notion = new Client({
  auth: process.env.NOTION_API_KEY,
});

export const DATABASE_ID = process.env.NOTION_DATABASE_ID!;

export type JobStatus =
  | "New"
  | "Tailored"
  | "Ready to Apply"
  | "Applied"
  | "Interview"
  | "Offer"
  | "Rejected"
  | "Ghosted";

export type SponsorshipStatus = "Yes" | "No" | "Unknown";
export type JobType = "Intern" | "Full-time";

export function detectJobType(title: string): JobType {
  const t = title.toLowerCase();
  if (t.includes("intern") || t.includes("internship") || t.includes("co-op") || t.includes("coop")) return "Intern";
  return "Full-time";
}

export interface Job {
  id: string;
  title: string;
  company: string;
  role: string;
  location: string;
  url: string | null;
  status: JobStatus | null;
  score: number | null;
  yoeRequired: string | null;
  sponsorship: SponsorshipStatus | null;
  dateFound: string | null;
  dateApplied: string | null;
  emailSummary: string | null;
  notes: string | null;
  jobType: JobType;
}

function getText(prop: any): string {
  return prop?.rich_text?.[0]?.plain_text ?? "";
}

function getTitle(prop: any): string {
  return prop?.title?.[0]?.plain_text ?? "";
}

export function pageToJob(page: any): Job {
  const p = page.properties;
  return {
    id: page.id,
    title: getTitle(p.Title),
    company: getText(p.Company),
    role: getText(p.Role),
    location: getText(p.Location),
    url: p.URL?.url ?? null,
    status: p.Status?.select?.name ?? null,
    score: p.Score?.number ?? null,
    yoeRequired: getText(p.YOE_Required) || null,
    sponsorship: p.Sponsorship?.select?.name ?? null,
    dateFound: p.DateFound?.date?.start ?? null,
    dateApplied: p.DateApplied?.date?.start ?? null,
    emailSummary: getText(p.EmailSummary),
    notes: getText(p.Notes),
    jobType: detectJobType(getTitle(p.Title)),
  };
}

export async function getJobs(): Promise<Job[]> {
  const res = await notion.databases.query({
    database_id: DATABASE_ID,
    sorts: [{ timestamp: "created_time", direction: "descending" }],
  });
  return res.results.map(pageToJob);
}

export async function addJob(job: {
  title: string;
  company: string;
  role: string;
  location: string;
  url: string;
  notes: string;
  yoeRequired?: string;
  sponsorship?: SponsorshipStatus;
}): Promise<Job> {
  const page = await notion.pages.create({
    parent: { database_id: DATABASE_ID },
    properties: {
      Title: { title: [{ text: { content: job.title } }] },
      Company: { rich_text: [{ text: { content: job.company } }] },
      Role: { rich_text: [{ text: { content: job.role } }] },
      Location: { rich_text: [{ text: { content: job.location } }] },
      URL: { url: job.url || null },
      Status: { select: { name: "New" } },
      DateFound: { date: { start: todayPST() } },
      Notes: { rich_text: [{ text: { content: job.notes } }] },
      ...(job.yoeRequired ? { YOE_Required: { rich_text: [{ text: { content: job.yoeRequired } }] } } : {}),
      ...(job.sponsorship ? { Sponsorship: { select: { name: job.sponsorship } } } : {}),
    },
  });
  return pageToJob(page);
}

export async function updateStatus(id: string, status: JobStatus): Promise<void> {
  await notion.pages.update({
    page_id: id,
    properties: {
      Status: { select: { name: status } },
      ...(status === "Applied"
        ? { DateApplied: { date: { start: todayPST() } } }
        : {}),
    },
  });
}

export async function markReadyToApply(ids: string[]): Promise<void> {
  await Promise.all(ids.map(id => updateStatus(id, "Ready to Apply")));
}
