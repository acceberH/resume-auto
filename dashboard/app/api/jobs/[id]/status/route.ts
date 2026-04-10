import { NextRequest, NextResponse } from "next/server";
import { updateStatus, JobStatus } from "@/lib/notion";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { status } = await req.json();
  await updateStatus(id, status as JobStatus);
  return NextResponse.json({ ok: true });
}
