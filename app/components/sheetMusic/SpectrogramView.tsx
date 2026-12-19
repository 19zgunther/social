"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  SHEET_FFT_SIZE,
  computeMagnitudeSpectrum,
} from "./sheetMusicFft";

type SpectrogramViewProps = {
  /** CSS height — match metronome (~220) */
  height?: number;
  className?: string;
};

const SPEC_MIN_HZ = 70;
const SPEC_MAX_HZ = 2000;

/** Higher = more columns/sec (faster scroll). */
const SPEED_OPTIONS: { id: string; label: string; intervalMs: number }[] = [
  { id: "slow", label: "Slow", intervalMs: 90 },
  { id: "med", label: "Med", intervalMs: 45 },
  { id: "fast", label: "Fast", intervalMs: 22 },
  { id: "max", label: "Max", intervalMs: 12 },
];

function heatRgb(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  if (x < 0.25) {
    const u = x / 0.25;
    return [Math.round(10 + 20 * u), Math.round(10 + 40 * u), Math.round(30 + 100 * u)];
  }
  if (x < 0.5) {
    const u = (x - 0.25) / 0.25;
    return [Math.round(30 + 20 * u), Math.round(50 + 120 * u), Math.round(130 + 80 * u)];
  }
  if (x < 0.75) {
    const u = (x - 0.5) / 0.25;
    return [Math.round(50 + 180 * u), Math.round(170 + 60 * u), Math.round(210 - 150 * u)];
  }
  const u = (x - 0.75) / 0.25;
  return [Math.round(230 + 25 * u), Math.round(230 - 40 * u), Math.round(60 - 40 * u)];
}

export default function SpectrogramView({
  height = 220,
  className = "",
}: SpectrogramViewProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<"starting" | "live" | "need_tap" | "error">(
    "starting",
  );
  const [speedId, setSpeedId] = useState("med");
  const startRef = useRef<(() => Promise<void>) | null>(null);
  const intervalMsRef = useRef(
    SPEED_OPTIONS.find((o) => o.id === "med")?.intervalMs ?? 45,
  );

  const onSpeedChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value;
    setSpeedId(next);
    const opt = SPEED_OPTIONS.find((o) => o.id === next);
    if (opt) {
      intervalMsRef.current = opt.intervalMs;
    }
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    let cancelled = false;
    let rafId = 0;
    let audioContext: AudioContext | null = null;
    let mediaStream: MediaStream | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let highpass: BiquadFilterNode | null = null;
    let lastColMs = 0;
    let sampleRate = 44100;
    let cssW = 0;
    let dpr = 1;

    const timeBuf = new Float32Array(SHEET_FFT_SIZE);
    const byteBuf = new Uint8Array(SHEET_FFT_SIZE);
    const windowed = new Float32Array(SHEET_FFT_SIZE);
    const re = new Float32Array(SHEET_FFT_SIZE);
    const im = new Float32Array(SHEET_FFT_SIZE);
    const mag = new Float32Array(SHEET_FFT_SIZE / 2);

    const fillTime = () => {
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

    const resizeCanvas = () => {
      dpr = Math.max(1, window.devicePixelRatio || 1);
      cssW = Math.max(40, wrap.clientWidth);
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = "#0a0a12";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    };

    const appendColumn = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx || cssW < 2) return;

      fillTime();
      computeMagnitudeSpectrum(timeBuf, windowed, re, im, mag);

      const binHz = sampleRate / SHEET_FFT_SIZE;
      const minBin = Math.max(1, Math.floor(SPEC_MIN_HZ / binHz));
      const maxBin = Math.min(mag.length - 1, Math.ceil(SPEC_MAX_HZ / binHz));

      let peak = 1e-12;
      for (let k = minBin; k <= maxBin; k++) {
        if (mag[k] > peak) peak = mag[k];
      }

      const bmpW = canvas.width;
      const bmpH = canvas.height;

      // Scroll bitmap left by 1 device pixel
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(canvas, dpr, 0, bmpW - dpr, bmpH, 0, 0, bmpW - dpr, bmpH);

      // Paint new column(s) on the right (dpr wide for sharp scroll)
      const logMin = Math.log(SPEC_MIN_HZ);
      const logMax = Math.log(SPEC_MAX_HZ);
      const img = ctx.createImageData(Math.max(1, Math.round(dpr)), bmpH);
      const data = img.data;
      const colW = img.width;

      for (let y = 0; y < bmpH; y++) {
        const t = 1 - y / Math.max(1, bmpH - 1);
        const hz = Math.exp(logMin + t * (logMax - logMin));
        const bin = hz / binHz;
        const i0 = Math.max(minBin, Math.min(maxBin, Math.floor(bin)));
        const i1 = Math.min(maxBin, i0 + 1);
        const f = bin - i0;
        const m = mag[i0] * (1 - f) + mag[i1] * f;
        const db = Math.log10((m + 1e-12) / peak);
        const intensity = Math.max(0, Math.min(1, (db + 2.2) / 2.2));
        const [r, g, b] = heatRgb(intensity);
        for (let x = 0; x < colW; x++) {
          const o = (y * colW + x) * 4;
          data[o] = r;
          data[o + 1] = g;
          data[o + 2] = b;
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, bmpW - colW, 0);
    };

    const frame = (now: number) => {
      if (cancelled) return;
      if (Math.max(40, wrap.clientWidth) !== cssW) {
        resizeCanvas();
      }
      if (analyser && now - lastColMs >= intervalMsRef.current) {
        lastColMs = now;
        appendColumn();
      }
      rafId = requestAnimationFrame(frame);
    };

    const teardownAudio = () => {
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
    };

    const startAudio = async () => {
      teardownAudio();
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        if (cancelled) {
          teardownAudio();
          return;
        }
        audioContext = new AudioContext();
        await audioContext.resume();
        sampleRate = audioContext.sampleRate;

        highpass = audioContext.createBiquadFilter();
        highpass.type = "highpass";
        highpass.frequency.value = 60;
        highpass.Q.value = 0.707;

        analyser = audioContext.createAnalyser();
        analyser.fftSize = SHEET_FFT_SIZE;
        analyser.smoothingTimeConstant = 0;

        source = audioContext.createMediaStreamSource(mediaStream);
        source.connect(highpass);
        highpass.connect(analyser);

        resizeCanvas();
        setStatus("live");
      } catch {
        if (!cancelled) setStatus("need_tap");
      }
    };

    startRef.current = startAudio;
    resizeCanvas();
    void startAudio();
    rafId = requestAnimationFrame(frame);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      teardownAudio();
      startRef.current = null;
    };
  }, [height]);

  const onEnableClick = () => {
    void startRef.current?.();
  };

  return (
    <div
      ref={wrapRef}
      className={`relative min-w-[100px] flex-1 overflow-hidden rounded-md border border-border bg-[#0a0a12] ${className}`}
      style={{ height }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {status === "starting" ? (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-2 text-center text-[10px] text-muted">
          Spectrogram…
        </p>
      ) : null}
      {status === "need_tap" || status === "error" ? (
        <button
          type="button"
          className="absolute inset-0 flex items-center justify-center bg-black/50 px-2 text-center text-[11px] text-foreground"
          onClick={onEnableClick}
        >
          Tap to enable mic
        </button>
      ) : null}
      {status === "live" ? (
        <p className="pointer-events-none absolute bottom-1 left-1 text-[9px] text-white/45">
          freq ↑
        </p>
      ) : null}
      <label className="absolute right-1 top-1 flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/80">
        <span className="sr-only">Spectrogram speed</span>
        <select
          className="max-w-[4.5rem] bg-transparent text-[10px] text-white outline-none"
          value={speedId}
          onChange={onSpeedChange}
          aria-label="Spectrogram scroll speed"
        >
          {SPEED_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id} className="text-foreground">
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
