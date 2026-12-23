/**
 * Shared mic + FFT graph for spectrogram and pitch tracking (one stream).
 * Optional PCM capture → WAV for scale-recording ground truth.
 */

import {
  SHEET_FFT_SIZE,
  computeMagnitudeSpectrum,
} from "./sheetMusicFft";
import { encodeWavBase64 } from "./wavEncode";

export type WavCaptureResult = {
  sampleRate: number;
  durationMs: number;
  wavBase64: string;
};

export type SheetMusicAudioHandle = {
  start: () => Promise<void>;
  stop: () => void;
  isRunning: () => boolean;
  getSampleRate: () => number;
  getRms: () => number;
  /** Latest magnitude spectrum (fftSize/2). Treat as read-only. */
  getMag: () => Float32Array;
  /** Subscribe to each processed audio frame. Returns unsubscribe. */
  onFrame: (cb: (now: number) => void) => () => void;
  /** Start buffering raw PCM (mono) for a WAV export. */
  startWavCapture: () => void;
  /** Stop PCM buffer and return a mono 16-bit WAV as base64. */
  stopWavCapture: () => WavCaptureResult | null;
};

export function createSheetMusicAudio(): SheetMusicAudioHandle {
  let audioContext: AudioContext | null = null;
  let mediaStream: MediaStream | null = null;
  let analyser: AnalyserNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let highpass: BiquadFilterNode | null = null;
  let captureProcessor: ScriptProcessorNode | null = null;
  let captureMute: GainNode | null = null;
  let rafId = 0;
  let running = false;
  let latestRms = 0;
  let sampleRate = 44100;
  let capturing = false;
  let captureChunks: Float32Array[] = [];
  let captureStartedAt = 0;

  const timeBuf = new Float32Array(SHEET_FFT_SIZE);
  const byteBuf = new Uint8Array(SHEET_FFT_SIZE);
  const windowed = new Float32Array(SHEET_FFT_SIZE);
  const re = new Float32Array(SHEET_FFT_SIZE);
  const im = new Float32Array(SHEET_FFT_SIZE);
  const mag = new Float32Array(SHEET_FFT_SIZE / 2);

  const listeners = new Set<(now: number) => void>();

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

  const computeRms = () => {
    let s = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      s += timeBuf[i] * timeBuf[i];
    }
    return Math.sqrt(s / timeBuf.length);
  };

  const tearDownCaptureNodes = () => {
    try {
      captureProcessor?.disconnect();
      captureMute?.disconnect();
      if (highpass && captureProcessor) {
        highpass.disconnect(captureProcessor);
      }
    } catch {
      // ignore
    }
    if (captureProcessor) {
      captureProcessor.onaudioprocess = null;
    }
    captureProcessor = null;
    captureMute = null;
  };

  const tick = () => {
    if (!running || !analyser) return;
    fillTimeBuffer();
    latestRms = computeRms();
    computeMagnitudeSpectrum(timeBuf, windowed, re, im, mag);
    const now = performance.now();
    for (const cb of listeners) {
      cb(now);
    }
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
      sampleRate = audioContext.sampleRate;

      highpass = audioContext.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = 70;
      highpass.Q.value = 0.707;

      analyser = audioContext.createAnalyser();
      analyser.fftSize = SHEET_FFT_SIZE;
      analyser.smoothingTimeConstant = 0;

      source = audioContext.createMediaStreamSource(mediaStream);
      source.connect(highpass);
      highpass.connect(analyser);

      running = true;
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      capturing = false;
      captureChunks = [];
      tearDownCaptureNodes();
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
      latestRms = 0;
    },
    isRunning() {
      return running;
    },
    getSampleRate() {
      return sampleRate;
    },
    getRms() {
      return latestRms;
    },
    getMag() {
      return mag;
    },
    onFrame(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    startWavCapture() {
      if (!running || !audioContext || !highpass || capturing) return;
      tearDownCaptureNodes();
      captureChunks = [];
      capturing = true;
      captureStartedAt = performance.now();

      // ScriptProcessor still works everywhere; mute→destination keeps the callback firing.
      captureProcessor = audioContext.createScriptProcessor(4096, 1, 1);
      captureMute = audioContext.createGain();
      captureMute.gain.value = 0;
      captureProcessor.onaudioprocess = (event) => {
        if (!capturing) return;
        const input = event.inputBuffer.getChannelData(0);
        captureChunks.push(new Float32Array(input));
      };
      highpass.connect(captureProcessor);
      captureProcessor.connect(captureMute);
      captureMute.connect(audioContext.destination);
    },
    stopWavCapture() {
      if (!capturing) return null;
      capturing = false;
      tearDownCaptureNodes();

      let total = 0;
      for (const chunk of captureChunks) {
        total += chunk.length;
      }
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of captureChunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      captureChunks = [];

      const durationMs = Math.max(
        1,
        Math.round(performance.now() - captureStartedAt),
      );
      const wavBase64 = encodeWavBase64(merged, sampleRate);
      return { sampleRate, durationMs, wavBase64 };
    },
  };
}
