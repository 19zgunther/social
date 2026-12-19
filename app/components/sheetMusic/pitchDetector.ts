/**
 * Guitar-oriented pitch tracker (no libraries):
 *   onset → wait out pluck attack → STFT (own FFT) + harmonic fundamental
 *   → guitar-range clamp + median vote → envelope note-off
 */

import {
  SHEET_FFT_SIZE,
  computeMagnitudeSpectrum,
} from "./sheetMusicFft";

export type PitchSample = {
  frequency: number;
  midi: number;
  clarity: number;
  rms: number;
};

export type PitchDetectorHandle = {
  start: () => Promise<void>;
  stop: () => void;
  getStableMidi: () => number | null;
  getRawSample: () => PitchSample | null;
  getRms: () => number;
};

/** Standard guitar range: E2 … E6 */
const GUITAR_MIDI_MIN = 40;
const GUITAR_MIDI_MAX = 88;
const MIN_HZ = 82;
const MAX_HZ = 1320;

const FFT_SIZE = SHEET_FFT_SIZE;
const SILENCE_RMS = 0.0035;
const ONSET_MIN_RMS = 0.012;
const ONSET_RATIO = 1.55;
const ONSET_REFRACTORY_MS = 90;
const POST_ONSET_WAIT_MS = 55;
const MEDIAN_WINDOW = 5;
const NOTE_OFF_PEAK_RATIO = 0.12;
const NOTE_OFF_FRAMES = 8;
const TRACK_DROPOUT_FRAMES = 10;

/** Harmonics used in the product / sum score */
const HARM_COUNT = 5;
/** Minimum clarity (0..1) after normalizing the spectrum */
const MIN_CLARITY = 0.12;

type SpectralPitch = {
  frequency: number;
  clarity: number;
};

function frequencyToMidi(hz: number): number {
  return Math.round(69 + 12 * Math.log2(hz / 440));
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

function bufferRms(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) {
    s += buf[i] * buf[i];
  }
  return Math.sqrt(s / buf.length);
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

/**
 * Interpolated magnitude at a fractional bin (linear between neighbors).
 */
function magAt(mag: Float32Array, bin: number): number {
  if (bin <= 0) return mag[0];
  if (bin >= mag.length - 1) return mag[mag.length - 1];
  const i = Math.floor(bin);
  const f = bin - i;
  return mag[i] * (1 - f) + mag[i + 1] * f;
}

/**
 * STFT frame → fundamental via harmonic product spectrum + harmonic sum.
 * Scores candidate fundamentals in [MIN_HZ, MAX_HZ] from spectral peaks.
 */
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
  for (let h = 1; h <= HARM_COUNT; h++) {
    const bin = (hz * h) / binHz;
    if (bin >= mag.length - 1) break;
    const m = magAt(mag, bin) * invMax;
    logProd += Math.log(m + 1e-8);
    harmSum += m / h;
    if (m > peakGate * 0.45) present += 1;
  }
  const hps = Math.exp(logProd / HARM_COUNT);
  const score = hps * 0.7 + harmSum * 0.3;
  return { score, present };
}

function stftFundamental(
  mag: Float32Array,
  sampleRate: number,
  fftSize: number,
): SpectralPitch | null {
  const binHz = sampleRate / fftSize;
  const minBin = Math.max(1, Math.floor(MIN_HZ / binHz));
  const maxBin = Math.min(mag.length - 2, Math.ceil(MAX_HZ / binHz));

  // Peak magnitude in-band for normalization
  let maxMag = 0;
  for (let k = minBin; k <= maxBin; k++) {
    if (mag[k] > maxMag) maxMag = mag[k];
  }
  if (maxMag < 1e-10) {
    return null;
  }

  // Work on a normalized copy of the band (local array would be heavy;
  // scale lookups via factor instead)
  const invMax = 1 / maxMag;
  const peakGate = 0.12; // relative to peak after normalize

  // Collect local peaks (compare raw mag; gate relative to max)
  const peaks: number[] = [];
  const rawGate = maxMag * peakGate;
  for (let k = minBin + 1; k < maxBin; k++) {
    if (mag[k] >= rawGate && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) {
      peaks.push(parabolicBin(mag, k));
    }
  }
  if (peaks.length === 0) {
    return null;
  }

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
  // Coarse grid fill so weak fundamentals still get scored
  for (let hz = MIN_HZ; hz <= MAX_HZ; hz += 2) {
    candidateHz.add(hz);
  }

  let bestHz = -1;
  let bestScore = 0;

  for (const hz of candidateHz) {
    const { score, present } = scoreFundamental(mag, hz, binHz, invMax, peakGate);
    if (present < 2) continue;
    if (score > bestScore) {
      bestScore = score;
      bestHz = hz;
    }
  }

  if (bestHz < 0) {
    return null;
  }

  // Fine refine ±3 Hz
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

  // Clarity from how peaky / harmonic the best score is (norm spectrum ∈ 0..1)
  const clarity = Math.min(1, refinedScore);
  if (clarity < MIN_CLARITY) {
    return null;
  }

  return {
    frequency: refinedHz,
    clarity,
  };
}

export function createPitchDetector(): PitchDetectorHandle {
  let audioContext: AudioContext | null = null;
  let mediaStream: MediaStream | null = null;
  let analyser: AnalyserNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let highpass: BiquadFilterNode | null = null;
  let rafId = 0;
  let running = false;

  let latest: PitchSample | null = null;
  let stableMidi: number | null = null;
  let latestRms = 0;
  let smoothRms = 0;
  let notePeakRms = 0;
  let offFrames = 0;
  let dropoutFrames = 0;
  let lastOnsetMs = 0;
  let awaitPitchUntilMs = 0;
  let inNote = false;
  const midiVotes: number[] = [];

  // FFT working buffers (reused)
  const timeBuf = new Float32Array(FFT_SIZE);
  const byteBuf = new Uint8Array(FFT_SIZE);
  const windowed = new Float32Array(FFT_SIZE);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const mag = new Float32Array(FFT_SIZE / 2);

  const fillTimeBuffer = () => {
    if (!analyser) return;
    if (typeof analyser.getFloatTimeDomainData === "function") {
      analyser.getFloatTimeDomainData(timeBuf);
      return;
    }
    analyser.getByteTimeDomainData(byteBuf);
    for (let i = 0; i < byteBuf.length; i++) {
      timeBuf[i] = (byteBuf[i] - 128) / 128;
    }
  };

  const computeSpectrum = () => {
    computeMagnitudeSpectrum(timeBuf, windowed, re, im, mag);
  };

  const clearNote = () => {
    stableMidi = null;
    notePeakRms = 0;
    offFrames = 0;
    dropoutFrames = 0;
    inNote = false;
    midiVotes.length = 0;
    awaitPitchUntilMs = 0;
  };

  const pushVote = (midi: number) => {
    midiVotes.push(midi);
    if (midiVotes.length > MEDIAN_WINDOW) {
      midiVotes.shift();
    }
  };

  const tick = () => {
    if (!running || !analyser || !audioContext) return;

    fillTimeBuffer();
    const now = performance.now();
    const rms = bufferRms(timeBuf);
    latestRms = rms;
    smoothRms = smoothRms === 0 ? rms : smoothRms * 0.7 + rms * 0.3;

    const onset =
      rms >= ONSET_MIN_RMS &&
      rms > smoothRms * ONSET_RATIO &&
      now - lastOnsetMs >= ONSET_REFRACTORY_MS;

    if (onset) {
      lastOnsetMs = now;
      awaitPitchUntilMs = now + POST_ONSET_WAIT_MS;
      stableMidi = null;
      midiVotes.length = 0;
      notePeakRms = rms;
      offFrames = 0;
      dropoutFrames = 0;
      inNote = true;
      latest = null;
      smoothRms = rms;
      rafId = requestAnimationFrame(tick);
      return;
    }

    if (rms > notePeakRms) {
      notePeakRms = rms;
    }

    if (inNote) {
      const quiet =
        rms < SILENCE_RMS ||
        (notePeakRms > 0 && rms < notePeakRms * NOTE_OFF_PEAK_RATIO);
      if (quiet) {
        offFrames += 1;
        if (offFrames >= NOTE_OFF_FRAMES) {
          clearNote();
          latest = null;
          rafId = requestAnimationFrame(tick);
          return;
        }
      } else {
        offFrames = 0;
      }
    }

    if (inNote && now < awaitPitchUntilMs) {
      latest = null;
      rafId = requestAnimationFrame(tick);
      return;
    }

    if (!inNote && rms < ONSET_MIN_RMS) {
      latest = null;
      rafId = requestAnimationFrame(tick);
      return;
    }

    if (!inNote && rms >= ONSET_MIN_RMS) {
      inNote = true;
      notePeakRms = rms;
      awaitPitchUntilMs = now;
    }

    computeSpectrum();
    const spectral = stftFundamental(mag, audioContext.sampleRate, FFT_SIZE);
    if (!spectral) {
      dropoutFrames += 1;
      latest = null;
      if (
        inNote &&
        stableMidi !== null &&
        dropoutFrames >= TRACK_DROPOUT_FRAMES &&
        notePeakRms > 0 &&
        rms < notePeakRms * NOTE_OFF_PEAK_RATIO
      ) {
        clearNote();
      }
      rafId = requestAnimationFrame(tick);
      return;
    }

    dropoutFrames = 0;
    const rawMidi = frequencyToMidi(spectral.frequency);
    const guitarMidi = clampMidiToGuitar(rawMidi);
    if (guitarMidi === null) {
      latest = null;
      rafId = requestAnimationFrame(tick);
      return;
    }

    let voteMidi = guitarMidi;
    if (stableMidi !== null) {
      if (guitarMidi === stableMidi - 12) {
        voteMidi = stableMidi;
      } else if (guitarMidi === stableMidi + 12) {
        voteMidi = guitarMidi;
      } else if (Math.abs(guitarMidi - stableMidi) <= 1) {
        voteMidi = stableMidi;
      }
    }

    pushVote(voteMidi);
    const voted = midiVotes.length >= 3 ? medianInt(midiVotes) : voteMidi;

    stableMidi = voted;
    latest = {
      frequency: spectral.frequency,
      midi: voted,
      clarity: spectral.clarity,
      rms,
    };

    rafId = requestAnimationFrame(tick);
  };

  return {
    async start() {
      if (running) return;
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      audioContext = new AudioContext();
      await audioContext.resume();

      highpass = audioContext.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = 70;
      highpass.Q.value = 0.707;

      analyser = audioContext.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;

      source = audioContext.createMediaStreamSource(mediaStream);
      source.connect(highpass);
      highpass.connect(analyser);

      running = true;
      clearNote();
      smoothRms = 0;
      latestRms = 0;
      latest = null;
      lastOnsetMs = 0;
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      try {
        source?.disconnect();
        highpass?.disconnect();
      } catch {
        // ignore
      }
      source = null;
      highpass = null;
      analyser = null;
      if (audioContext) {
        void audioContext.close();
        audioContext = null;
      }
      if (mediaStream) {
        for (const track of mediaStream.getTracks()) {
          track.stop();
        }
        mediaStream = null;
      }
      clearNote();
      latest = null;
      latestRms = 0;
      smoothRms = 0;
    },
    getStableMidi() {
      return stableMidi;
    },
    getRawSample() {
      return latest;
    },
    getRms() {
      return latestRms;
    },
  };
}
