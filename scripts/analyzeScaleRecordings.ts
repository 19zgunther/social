import "dotenv/config";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

type DetectedEvent =
  | { kind: "on"; midi: number; at: number }
  | { kind: "off"; midi: number; at: number }
  | { kind: "retune"; midi: number };

type Frame = {
  t: number;
  rms: number;
  midi: number | null;
  frequency: number | null;
  onset: boolean;
};

function midiLabel(m: number): string {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

async function main() {
  const { rows } = await pool.query(`
    SELECT id, created_at, key_id, start_midi, expected_midis, detected_events,
           analysis_frames, sample_rate, duration_ms, user_id
    FROM sheet_music_scale_recordings
    ORDER BY created_at DESC
    LIMIT 20
  `);

  console.log(`Found ${rows.length} recordings\n`);

  for (const row of rows) {
    const expected = row.expected_midis as number[];
    const events = row.detected_events as DetectedEvent[];
    const frames = (row.analysis_frames ?? []) as Frame[];
    const ons = events.filter((e): e is Extract<DetectedEvent, { kind: "on" }> => e.kind === "on");
    const onsetFrames = frames.filter((f) => f.onset);

    let ei = 0;
    let matched = 0;
    const misses: number[] = [];
    const wrong: { exp: number; got: number }[] = [];
    for (const exp of expected) {
      let found = -1;
      for (let i = ei; i < ons.length; i++) {
        const got = ons[i].midi;
        if (got === exp || got === exp + 12 || got === exp - 12) {
          found = i;
          if (got !== exp) wrong.push({ exp, got });
          break;
        }
      }
      if (found >= 0) {
        matched += 1;
        ei = found + 1;
      } else {
        misses.push(exp);
      }
    }

    const extras = Math.max(0, ons.length - matched);

    console.log("====", String(row.id).slice(0, 8), row.key_id, `${(row.duration_ms / 1000).toFixed(1)}s`);
    console.log("expected:", expected.map(midiLabel).join(" "));
    console.log("detected:", ons.map((e) => midiLabel(e.midi)).join(" ") || "(none)");
    console.log(
      `score ${matched}/${expected.length} matched, misses=[${misses.map(midiLabel).join(" ")}], extras≈${extras}, octaveWrong=${wrong.length}`,
    );
    console.log(
      `frames=${frames.length} onsetMarks=${onsetFrames.length} pitched=${frames.filter((f) => f.midi != null).length}`,
    );

    if (onsetFrames.length) {
      console.log("onset t(ms):", onsetFrames.map((f) => Math.round(f.t)).join(", "));
    }

    if (frames.length) {
      const rmses = frames.map((f) => f.rms).sort((a, b) => a - b);
      const p = (q: number) => rmses[Math.floor(q * (rmses.length - 1))];
      console.log(
        "rms p10/p50/p90/max:",
        p(0.1).toFixed(4),
        p(0.5).toFixed(4),
        p(0.9).toFixed(4),
        rmses[rmses.length - 1].toFixed(4),
      );

      // Gaps between onset marks vs expected 8 notes
      if (onsetFrames.length >= 2) {
        const gaps: number[] = [];
        for (let i = 1; i < onsetFrames.length; i++) {
          gaps.push(onsetFrames[i].t - onsetFrames[i - 1].t);
        }
        const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
        console.log(
          "onset gaps ms min/avg/max:",
          Math.round(Math.min(...gaps)),
          Math.round(avg),
          Math.round(Math.max(...gaps)),
        );
      }

      // After each onset mark, did we get a locked midi soon?
      for (const of of onsetFrames) {
        const window = frames.filter((f) => f.t >= of.t && f.t <= of.t + 250);
        const firstMidi = window.find((f) => f.midi != null);
        const peakRms = Math.max(...window.map((f) => f.rms), 0);
        console.log(
          `  onset@${Math.round(of.t)} rms=${of.rms.toFixed(4)} peak250=${peakRms.toFixed(4)} lock=${firstMidi ? midiLabel(firstMidi.midi!) + "@" + Math.round(firstMidi.t) : "NONE"}`,
        );
      }
    }

    // Event timeline relative — ats are performance.now absolute; normalize
    if (ons.length) {
      const t0 = ons[0].at;
      for (const e of events) {
        if (e.kind === "on" || e.kind === "off") {
          console.log(`  evt ${e.kind} ${midiLabel(e.midi)} +${Math.round(e.at - t0)}ms`);
        } else {
          console.log(`  evt retune ${midiLabel(e.midi)}`);
        }
      }
    }
    console.log("");
  }

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
