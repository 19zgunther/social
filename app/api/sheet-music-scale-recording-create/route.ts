import { NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";

type Body = {
  key_id?: string;
  scale_type?: string;
  direction?: string;
  start_midi?: number;
  expected_midis?: number[];
  detected_events?: unknown;
  analysis_frames?: unknown;
  sample_rate?: number;
  duration_ms?: number;
  wav_base64?: string;
};

const MAX_WAV_BASE64_CHARS = 25_000_000; // ~18MB binary — plenty for a short scale take

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Body;
    const keyId = body.key_id?.trim() ?? "";
    const scaleType = body.scale_type?.trim() || "major";
    const direction = body.direction?.trim() || "ascending";
    const startMidi = body.start_midi;
    const expectedMidis = body.expected_midis;
    const sampleRate = body.sample_rate;
    const durationMs = body.duration_ms;
    const wavBase64 = body.wav_base64?.trim() ?? "";

    if (!keyId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "key_id is required." } },
        { status: 400 },
      );
    }
    if (
      typeof startMidi !== "number" ||
      !Number.isFinite(startMidi) ||
      startMidi < 0 ||
      startMidi > 127
    ) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "start_midi must be 0–127." } },
        { status: 400 },
      );
    }
    if (!Array.isArray(expectedMidis) || expectedMidis.length === 0) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "expected_midis must be a non-empty array.",
          },
        },
        { status: 400 },
      );
    }
    if (
      typeof sampleRate !== "number" ||
      !Number.isFinite(sampleRate) ||
      sampleRate < 8000
    ) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "sample_rate is invalid." } },
        { status: 400 },
      );
    }
    if (
      typeof durationMs !== "number" ||
      !Number.isFinite(durationMs) ||
      durationMs < 1
    ) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "duration_ms is invalid." } },
        { status: 400 },
      );
    }
    if (!wavBase64 || wavBase64.length > MAX_WAV_BASE64_CHARS) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "wav_base64 is missing or too large.",
          },
        },
        { status: 400 },
      );
    }

    const row = await prisma.sheet_music_scale_recordings.create({
      data: {
        user_id: authResult.user_id,
        key_id: keyId,
        scale_type: scaleType,
        direction,
        start_midi: Math.round(startMidi),
        expected_midis: expectedMidis,
        detected_events: (body.detected_events ?? []) as Prisma.InputJsonValue,
        analysis_frames:
          body.analysis_frames === undefined || body.analysis_frames === null
            ? Prisma.JsonNull
            : (body.analysis_frames as Prisma.InputJsonValue),
        sample_rate: Math.round(sampleRate),
        duration_ms: Math.round(durationMs),
        wav_base64: wavBase64,
      },
      select: {
        id: true,
        created_at: true,
        key_id: true,
        scale_type: true,
        direction: true,
        start_midi: true,
        sample_rate: true,
        duration_ms: true,
      },
    });

    return NextResponse.json(
      {
        item: {
          id: row.id,
          created_at: row.created_at.toISOString(),
          key_id: row.key_id,
          scale_type: row.scale_type,
          direction: row.direction,
          start_midi: row.start_midi,
          sample_rate: row.sample_rate,
          duration_ms: row.duration_ms,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("sheet_music_scale_recording_create_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "create_failed",
          message: "Failed to save scale recording.",
        },
      },
      { status: 500 },
    );
  }
}
