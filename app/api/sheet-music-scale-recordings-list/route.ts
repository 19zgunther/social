import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { isDeveloperUserId } from "@/app/lib/developerUserIds";
import { prisma } from "@/app/lib/prisma";

/** List scale takes (no WAV). Developers see all; others see their own. */
export async function GET(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const developer = isDeveloperUserId(authResult.user_id);
    const rows = await prisma.sheet_music_scale_recordings.findMany({
      where: developer ? undefined : { user_id: authResult.user_id },
      orderBy: { created_at: "desc" },
      take: 100,
      select: {
        id: true,
        created_at: true,
        user_id: true,
        key_id: true,
        scale_type: true,
        direction: true,
        start_midi: true,
        expected_midis: true,
        detected_events: true,
        sample_rate: true,
        duration_ms: true,
        users: { select: { username: true } },
      },
    });

    return NextResponse.json({
      items: rows.map((row) => ({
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
        sample_rate: row.sample_rate,
        duration_ms: row.duration_ms,
      })),
    });
  } catch (error) {
    console.error("sheet_music_scale_recordings_list_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "list_failed",
          message: "Failed to list scale recordings.",
        },
      },
      { status: 500 },
    );
  }
}
