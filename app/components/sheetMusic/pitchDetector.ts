/**
 * Onset-driven guitar pitch tracker on top of shared SheetMusicAudio.
 * Pluck onset → wait → median pitch vote → hold until next onset or envelope off.
 */

import type { SheetMusicAudioHandle } from "./sheetMusicAudio";

export type PitchNoteEvent =
  | { kind: "on"; midi: number; at: number }
  | { kind: "off"; midi: number; at: number }
  /** Correct pitch in place (e.g. octave promote) without changing timing */
  | { kind: "retune"; midi: number };

export type PitchDebugOverlay = {
  midi: number | null;
  frequency: number | null;
  /** Recent onset timestamps (performance.now) for spectrogram markers */
  onsetTimes: number[];
};

export type PitchTrackerHandle = {
  /** Enable note events while recording */
  setEnabled: (enabled: boolean) => void;
  pullEvents: () => PitchNoteEvent[];
  getDebug: () => PitchDebugOverlay;
  dispose: () => void;
};

const GUITAR_MIDI_MIN = 40;
const GUITAR_MIDI_MAX = 88;
const MIN_HZ = 82;
const MAX_HZ = 1320;

const SILENCE_RMS = 0.0025;
/** Soft enough for quieter fretted notes after a loud ring. */
const ONSET_MIN_RMS = 0.007;
/** RMS spike vs smoothed level (legacy path). */
const ONSET_RATIO = 1.28;
const ONSET_REFRACTORY_MS = 85;
const POST_ONSET_WAIT_MS = 45;
const VOTE_NEED = 2;
const MEDIAN_WINDOW = 5;
const NOTE_OFF_PEAK_RATIO = 0.09;
const NOTE_OFF_FRAMES = 12;
const HARM_COUNT = 5;
const MIN_CLARITY = 0.08;
const MAX_ONSET_MARKERS = 40;

/** Spectral flux: pluck transient even when sustain RMS stays high. */
const FLUX_MIN = 0.045;
const FLUX_SMOOTH = 0.82;

function frequencyToMidi(hz: number): number {
  return Math.round(69 + 12 * Math.log2(hz / 440));
}

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function clampMidiToGuitar(midi: number): number | null {
  let m = midi;
  while (m < GUITAR_MIDI_MIN) m += 12;
  while (m > GUITAR_MIDI_MAX) m -= 12;
  if (m < GUITAR_MIDI_MIN || m > GUITAR_MIDI_MAX) return null;
  return m;
}

function medianInt(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function magAt(mag: Float32Array, bin: number): number {
  if (bin <= 0) return mag[0];
  if (bin >= mag.length - 1) return mag[mag.length - 1];
  const i = Math.floor(bin);
  const f = bin - i;
  return mag[i] * (1 - f) + mag[i + 1] * f;
}

function parabolicBin(mag: Float32Array, k: number): number {
  if (k <= 0 || k >= mag.length - 1) return k;
  const y0 = mag[k - 1];
  const y1 = mag[k];
  const y2 = mag[k + 1];
  const denom = 2 * y1 - y2 - y0;
  if (Math.abs(denom) < 1e-12) return k;
  return k + (y2 - y0) / denom;
}

function scoreFundamental(
  mag: Float32Array,
  hz: number,
  binHz: number,
  invMax: number,
  peakGate: number,
): { score: number; present: number } {
  let logProd = 0;
  let harmSum = 0;
  let present = 0;
  let counted = 0;
  for (let h = 1; h <= HARM_COUNT; h++) {
    const bin = (hz * h) / binHz;
    if (bin >= mag.length - 1) break;
    const m = magAt(mag, bin) * invMax;
    logProd += Math.log(m + 1e-8);
    harmSum += m / h;
    counted += 1;
    if (m > peakGate * 0.4) present += 1;
  }
  if (counted < 2) return { score: 0, present: 0 };
  const hps = Math.exp(logProd / counted);
  return { score: hps * 0.7 + harmSum * 0.3, present };
}

/**
 * Prefer true f0 over 2·f0 / 3·f0 (guitar spectra often peak on partials).
 * If a sub-octave scores nearly as well, take the lower one.
 */
function preferLowerOctave(
  mag: Float32Array,
  hz: number,
  score: number,
  binHz: number,
  invMax: number,
  peakGate: number,
): number {
  let bestHz = hz;
  let bestScore = score;
  let candidate = hz;
  for (let step = 0; step < 2; step++) {
    const half = candidate / 2;
    if (half < MIN_HZ) break;
    const { score: halfScore, present } = scoreFundamental(
      mag,
      half,
      binHz,
      invMax,
      peakGate,
    );
    // Strong bias toward lower octave when plausible (guitar fundamentals).
    if (present >= 2 && halfScore >= bestScore * 0.72) {
      bestHz = half;
      bestScore = halfScore;
      candidate = half;
    } else {
      break;
    }
  }
  return bestHz;
}

function stftFundamental(
  mag: Float32Array,
  sampleRate: number,
): { frequency: number; clarity: number } | null {
  const binHz = sampleRate / (mag.length * 2);
  const minBin = Math.max(1, Math.floor(MIN_HZ / binHz));
  const maxBin = Math.min(mag.length - 2, Math.ceil(MAX_HZ / binHz));

  let maxMag = 0;
  for (let k = minBin; k <= maxBin; k++) {
    if (mag[k] > maxMag) maxMag = mag[k];
  }
  if (maxMag < 1e-10) return null;

  const invMax = 1 / maxMag;
  const peakGate = 0.1;
  const rawGate = maxMag * peakGate;
  const peaks: number[] = [];
  for (let k = minBin + 1; k < maxBin; k++) {
    if (mag[k] >= rawGate && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) {
      peaks.push(parabolicBin(mag, k));
    }
  }
  if (peaks.length === 0) return null;

  const ranked = [...peaks].sort((a, b) => magAt(mag, b) - magAt(mag, a));
  const topPeaks = ranked.slice(0, Math.min(12, ranked.length));
  const candidateHz = new Set<number>();
  for (const peakBin of topPeaks) {
    const peakHz = peakBin * binHz;
    for (let h = 1; h <= HARM_COUNT; h++) {
      const f0 = peakHz / h;
      if (f0 >= MIN_HZ && f0 <= MAX_HZ) {
        candidateHz.add(Math.round(f0 * 2) / 2);
      }
    }
  }
  for (let hz = MIN_HZ; hz <= Math.min(MAX_HZ, 500); hz += 1) {
    candidateHz.add(hz);
  }

  let bestHz = -1;
  let bestScore = 0;
  for (const hz of candidateHz) {
    const { score, present } = scoreFundamental(mag, hz, binHz, invMax, peakGate);
    if (present < 2) continue;
    // Mild preference for lower fundamentals (guitar).
    const octaveBias = hz < 300 ? 1.08 : hz < 500 ? 1.0 : 0.92;
    const biased = score * octaveBias;
    if (biased > bestScore) {
      bestScore = biased;
      bestHz = hz;
    }
  }
  if (bestHz < 0) return null;

  let refinedHz = bestHz;
  let refinedScore = bestScore;
  for (let hz = bestHz - 3; hz <= bestHz + 3; hz += 0.25) {
    if (hz < MIN_HZ || hz > MAX_HZ) continue;
    const { score, present } = scoreFundamental(mag, hz, binHz, invMax, peakGate);
    if (present < 2) continue;
    if (score > refinedScore) {
      refinedScore = score;
      refinedHz = hz;
    }
  }

  refinedHz = preferLowerOctave(
    mag,
    refinedHz,
    refinedScore,
    binHz,
    invMax,
    peakGate,
  );
  const final = scoreFundamental(mag, refinedHz, binHz, invMax, peakGate);
  if (final.score < MIN_CLARITY) return null;
  return { frequency: refinedHz, clarity: Math.min(1, final.score) };
}

function spectralFlux(
  mag: Float32Array,
  prev: Float32Array | null,
  sampleRate: number,
): number {
  if (!prev || prev.length !== mag.length) return 0;
  const binHz = sampleRate / (mag.length * 2);
  const minBin = Math.max(1, Math.floor(120 / binHz));
  const maxBin = Math.min(mag.length - 1, Math.ceil(2500 / binHz));
  let pos = 0;
  let energy = 0;
  for (let k = minBin; k <= maxBin; k++) {
    const d = mag[k] - prev[k];
    if (d > 0) pos += d;
    energy += mag[k];
  }
  if (energy < 1e-10) return 0;
  return pos / energy;
}

export function createPitchTracker(audio: SheetMusicAudioHandle): PitchTrackerHandle {
  let enabled = false;
  let smoothRms = 0;
  let smoothFlux = 0;
  let notePeakRms = 0;
  let offFrames = 0;
  let lastOnsetMs = 0;
  let awaitPitchUntilMs = 0;
  let openSinceMs = 0;
  let lockedMidi: number | null = null;
  let latestFreq: number | null = null;
  const midiVotes: number[] = [];
  const pendingEvents: PitchNoteEvent[] = [];
  const onsetTimes: number[] = [];
  let prevMag: Float32Array | null = null;

  const emitOff = (at: number) => {
    if (lockedMidi === null) return;
    pendingEvents.push({ kind: "off", midi: lockedMidi, at });
    lockedMidi = null;
  };

  const resetOpen = (now: number, rms: number) => {
    midiVotes.length = 0;
    latestFreq = null;
    notePeakRms = rms;
    offFrames = 0;
    openSinceMs = now;
    awaitPitchUntilMs = now + POST_ONSET_WAIT_MS;
    lockedMidi = null;
  };

  const onFrame = (now: number) => {
    const rms = audio.getRms();
    const mag = audio.getMag();
    const sampleRate = audio.getSampleRate();

    const flux = spectralFlux(mag, prevMag, sampleRate);
    if (!prevMag || prevMag.length !== mag.length) {
      prevMag = new Float32Array(mag.length);
    }
    prevMag.set(mag);

    smoothRms = smoothRms === 0 ? rms : smoothRms * 0.78 + rms * 0.22;
    smoothFlux = smoothFlux === 0 ? flux : smoothFlux * FLUX_SMOOTH + flux * (1 - FLUX_SMOOTH);

    const rmsOnset =
      rms >= ONSET_MIN_RMS &&
      rms > smoothRms * ONSET_RATIO &&
      now - lastOnsetMs >= ONSET_REFRACTORY_MS;

    const fluxOnset =
      flux >= FLUX_MIN &&
      flux > smoothFlux * 1.55 &&
      rms >= ONSET_MIN_RMS * 0.65 &&
      now - lastOnsetMs >= ONSET_REFRACTORY_MS;

    const onset = rmsOnset || fluxOnset;

    // Always track onsets for debug overlay (even when not recording)
    if (onset) {
      lastOnsetMs = now;
      onsetTimes.push(now);
      if (onsetTimes.length > MAX_ONSET_MARKERS) {
        onsetTimes.shift();
      }
      smoothRms = Math.max(smoothRms, rms);
      smoothFlux = Math.max(smoothFlux, flux);

      if (enabled) {
        // New pluck ends previous note
        emitOff(now);
        resetOpen(now, rms);
      }
      return;
    }

    if (!enabled) {
      return;
    }

    // No active open note window — soft-start if sustained pitched energy appears
    if (openSinceMs <= 0) {
      if (rms >= ONSET_MIN_RMS * 1.2 && now - lastOnsetMs >= ONSET_REFRACTORY_MS * 2) {
        const spectral = stftFundamental(mag, sampleRate);
        if (spectral && spectral.clarity >= MIN_CLARITY) {
          lastOnsetMs = now;
          onsetTimes.push(now);
          if (onsetTimes.length > MAX_ONSET_MARKERS) {
            onsetTimes.shift();
          }
          resetOpen(now, rms);
        }
      }
      return;
    }

    if (rms > notePeakRms) {
      notePeakRms = rms;
    }

    // Envelope note-off
    const quiet =
      rms < SILENCE_RMS ||
      (notePeakRms > 0 && rms < notePeakRms * NOTE_OFF_PEAK_RATIO);
    if (quiet) {
      offFrames += 1;
      if (offFrames >= NOTE_OFF_FRAMES) {
        emitOff(now);
        openSinceMs = 0;
        midiVotes.length = 0;
        latestFreq = null;
        notePeakRms = 0;
        offFrames = 0;
      }
      return;
    }
    offFrames = 0;

    // Still in attack — don't vote pitch yet
    if (now < awaitPitchUntilMs) {
      return;
    }

    const spectral = stftFundamental(mag, sampleRate);
    if (!spectral) {
      return;
    }

    const guitarMidi = clampMidiToGuitar(frequencyToMidi(spectral.frequency));
    if (guitarMidi === null) {
      return;
    }

    latestFreq = spectral.frequency;

    let vote = guitarMidi;
    if (lockedMidi !== null) {
      // Prefer staying put; allow octave-down correction, avoid promoting up from noise.
      if (guitarMidi === lockedMidi + 12) {
        vote = lockedMidi;
      } else if (guitarMidi === lockedMidi - 12) {
        vote = guitarMidi;
        lockedMidi = vote;
        pendingEvents.push({ kind: "retune", midi: vote });
      } else if (Math.abs(guitarMidi - lockedMidi) <= 1) {
        vote = lockedMidi;
      }
    }

    midiVotes.push(vote);
    if (midiVotes.length > MEDIAN_WINDOW) {
      midiVotes.shift();
    }

    if (lockedMidi === null && midiVotes.length >= VOTE_NEED) {
      const midi = medianInt(midiVotes);
      lockedMidi = midi;
      // Note starts at onset time (openSinceMs), not when pitch locked
      pendingEvents.push({ kind: "on", midi, at: openSinceMs });
    }
  };

  const unsub = audio.onFrame(onFrame);

  return {
    setEnabled(next) {
      enabled = next;
      if (!next) {
        emitOff(performance.now());
        openSinceMs = 0;
        midiVotes.length = 0;
        latestFreq = null;
        notePeakRms = 0;
        offFrames = 0;
      } else {
        // Drop stale pre-record onset markers so overlays/analysis stay clean.
        onsetTimes.length = 0;
        lastOnsetMs = 0;
        openSinceMs = 0;
        midiVotes.length = 0;
        lockedMidi = null;
        latestFreq = null;
        notePeakRms = 0;
        offFrames = 0;
        smoothFlux = 0;
      }
    },
    pullEvents() {
      if (pendingEvents.length === 0) return [];
      const out = pendingEvents.slice();
      pendingEvents.length = 0;
      return out;
    },
    getDebug() {
      return {
        midi: lockedMidi,
        frequency: lockedMidi !== null ? midiToHz(lockedMidi) : latestFreq,
        onsetTimes: onsetTimes.slice(),
      };
    },
    dispose() {
      unsub();
      enabled = false;
      pendingEvents.length = 0;
    },
  };
}
