import {
  quarterNoteMs,
  type ScoreEvent,
  type ScoreSettings,
} from "./sheetMusicModel";

export type ScorePlaybackHandle = {
  stop: () => void;
};

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Very basic piano-ish tone: dual partials + short percussive envelope. */
function schedulePianoNote(
  ctx: AudioContext,
  midi: number,
  when: number,
  durationSec: number,
): void {
  const freq = midiToHz(midi);
  const master = ctx.createGain();
  master.connect(ctx.destination);

  const attack = 0.008;
  const release = Math.min(0.18, durationSec * 0.35);
  const sustainEnd = Math.max(when + attack, when + durationSec - release);

  master.gain.setValueAtTime(0.0001, when);
  master.gain.exponentialRampToValueAtTime(0.22, when + attack);
  master.gain.exponentialRampToValueAtTime(0.12, when + Math.min(0.12, durationSec * 0.4));
  master.gain.setValueAtTime(0.12, sustainEnd);
  master.gain.exponentialRampToValueAtTime(0.0001, when + durationSec);

  const partials: { type: OscillatorType; ratio: number; gain: number }[] = [
    { type: "triangle", ratio: 1, gain: 0.7 },
    { type: "sine", ratio: 2, gain: 0.22 },
    { type: "sine", ratio: 3, gain: 0.08 },
  ];

  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = partial.type;
    osc.frequency.value = freq * partial.ratio;
    gain.gain.value = partial.gain;
    osc.connect(gain);
    gain.connect(master);
    osc.start(when);
    osc.stop(when + durationSec + 0.02);
  }
}

/**
 * Schedule score events as a basic synth piano.
 * Uses the same quarter-note timing as recording (incl. 6/8 eighth-based BPM).
 */
export function playScoreEvents(
  events: ScoreEvent[],
  settings: ScoreSettings,
  onEnded: () => void,
): ScorePlaybackHandle {
  const ctx = new AudioContext();
  const msPerQuarter = quarterNoteMs(settings);
  const startAt = ctx.currentTime + 0.05;
  let t = startAt;

  for (const event of events) {
    const durationSec = (event.durationBeats * msPerQuarter) / 1000;
    if (event.kind === "note" && event.midi > 0) {
      // Slightly shorter than full duration so notes don't smear together
      const sounding = Math.max(0.04, durationSec * 0.9);
      schedulePianoNote(ctx, event.midi, t, sounding);
    }
    t += durationSec;
  }

  const totalMs = Math.max(0, (t - startAt) * 1000) + 80;
  let ended = false;
  const endTimer = window.setTimeout(() => {
    if (ended) return;
    ended = true;
    void ctx.close();
    onEnded();
  }, totalMs);

  return {
    stop() {
      if (ended) return;
      ended = true;
      window.clearTimeout(endTimer);
      void ctx.close();
    },
  };
}
