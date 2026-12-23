/**
 * Offline re-check of stored WAVs: RMS peaks + spectral-flux-ish onsets.
 * Does not run the full browser tracker; sanity-checks whether plucks are in the audio.
 */
import "dotenv/config";
import { Pool } from "pg";
import { writeFileSync } from "node:fs";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

function decodeWavBase64(b64: string): { sampleRate: number; samples: Float32Array } {
  const buf = Buffer.from(b64, "base64");
  const sampleRate = buf.readUInt32LE(24);
  const bits = buf.readUInt16LE(34);
  const dataSize = buf.readUInt32LE(40);
  const dataStart = 44;
  if (bits !== 16) throw new Error(`unsupported bits ${bits}`);
  const n = Math.floor(dataSize / 2);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = buf.readInt16LE(dataStart + i * 2) / 32768;
  }
  return { sampleRate, samples };
}

function findOnsets(samples: Float32Array, sampleRate: number) {
  const win = Math.floor(sampleRate * 0.01); // 10ms
  const hop = Math.floor(sampleRate * 0.005);
  const rms: number[] = [];
  for (let i = 0; i + win < samples.length; i += hop) {
    let s = 0;
    for (let j = 0; j < win; j++) s += samples[i + j] * samples[i + j];
    rms.push(Math.sqrt(s / win));
  }
  const onsets: { tMs: number; rms: number }[] = [];
  let smooth = rms[0] ?? 0;
  let last = -999;
  for (let i = 1; i < rms.length; i++) {
    smooth = smooth * 0.85 + rms[i] * 0.15;
    const tMs = (i * hop) / sampleRate * 1000;
    if (
      rms[i] > 0.008 &&
      rms[i] > smooth * 1.25 &&
      tMs - last > 80
    ) {
      onsets.push({ tMs, rms: rms[i] });
      last = tMs;
      smooth = rms[i];
    }
  }
  return { rms, onsets, hop, sampleRate };
}

async function main() {
  const { rows } = await pool.query(`
    SELECT id, key_id, expected_midis, detected_events, duration_ms, wav_base64
    FROM sheet_music_scale_recordings
    ORDER BY created_at DESC
  `);

  for (const row of rows) {
    const { sampleRate, samples } = decodeWavBase64(row.wav_base64);
    const { onsets } = findOnsets(samples, sampleRate);
    const expected = row.expected_midis as number[];
    const detectedOns = (row.detected_events as { kind: string }[]).filter(
      (e) => e.kind === "on",
    ).length;
    console.log(
      `${String(row.id).slice(0, 8)} ${row.key_id}: wavOnsets=${onsets.length} expected=${expected.length} liveDetected=${detectedOns}`,
    );
    console.log(
      "  wav onset ms:",
      onsets.map((o) => Math.round(o.tMs)).join(", "),
    );
  }
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
