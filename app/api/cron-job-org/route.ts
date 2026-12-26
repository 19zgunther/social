import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runEReaderDailyReminder } from "@/app/lib/eReaderReminder";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function handleCronPing(request: Request): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    console.error("cron_job_org_missing_cron_secret");
    return NextResponse.json(
      { error: { code: "cron_not_configured", message: "CRON_SECRET is not configured." } },
      { status: 500 },
    );
  }

  const provided = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${cronSecret}`;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Unauthorized." } },
      { status: 401 },
    );
  }

  try {
    const now = new Date();
    const eReaderReminder = await runEReaderDailyReminder(now);
    return NextResponse.json(
      {
        ok: true,
        ran_at: now.toISOString(),
        e_reader_reminder: eReaderReminder,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("cron_job_org_failed", error);
    return NextResponse.json(
      { error: { code: "cron_failed", message: "Failed to run hourly cron tasks." } },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handleCronPing(request);
}

export async function POST(request: Request) {
  return handleCronPing(request);
}
