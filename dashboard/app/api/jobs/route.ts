import { NextRequest, NextResponse } from "next/server";
import { getJobs, addJob } from "@/lib/notion";

export async function GET() {
  const jobs = await getJobs();
  return NextResponse.json(jobs);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const job = await addJob(body);
  return NextResponse.json(job);
}
