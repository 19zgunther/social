import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { isDeveloperUserId } from "@/app/lib/developerUserIds";
import { prisma } from "@/app/lib/prisma";

/** Fetch one scale take including WAV (developers: any; others: own only). */
export async function GET(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  const id = new URL(request.url).searchParams.get("id")?.trim() ?? "";
  if (!id) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "id is required." } },
      { status: 400 },
    );
  }

  try {
    const row = await prisma.sheet_music_scale_recordings.findUnique({
      where: { id },
      include: { users: { select: { username: true } } },
    });

    if (!row) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Recording not found." } },
        { status: 404 },
      );
    }

    const developer = isDeveloperUserId(authResult.user_id);
    if (!developer && row.user_id !== authResult.user_id) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Not allowed." } },
        { status: 403 },
      );
    }

    return NextResponse.json({
      item: {
        id: row.id,
        created_at: row.created_at.toISOString(),
        user_id: row.user_id,
        username: row.users.username,
        key_id: row.key_id,
        scale_type: row.scale_type,
        direction: row.direction,
        start_midi: row.start_midi,
        expected_midis: row.expected_midis,
        detected_events: row.detected_events,
        analysis_frames: row.analysis_frames,
        sample_rate: row.sample_rate,
        duration_ms: row.duration_ms,
        wav_base64: row.wav_base64,
      },
    });
  } catch (error) {
    console.error("sheet_music_scale_recording_get_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "get_failed",
          message: "Failed to load scale recording.",
        },
      },
      { status: 500 },
    );
  }
}
