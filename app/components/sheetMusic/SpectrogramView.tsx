"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { SheetMusicAudioHandle } from "./sheetMusicAudio";
import type { PitchDebugOverlay } from "./pitchDetector";

type SpectrogramViewProps = {
  audio: SheetMusicAudioHandle;
  getDebug?: () => PitchDebugOverlay;
  height?: number;
  className?: string;
};

const SPEC_MIN_HZ = 70;
const SPEC_MAX_HZ = 2000;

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

function hzToY(hz: number, cssH: number): number {
  const logMin = Math.log(SPEC_MIN_HZ);
  const logMax = Math.log(SPEC_MAX_HZ);
  const clamped = Math.max(SPEC_MIN_HZ, Math.min(SPEC_MAX_HZ, hz));
  const t = (Math.log(clamped) - logMin) / (logMax - logMin);
  return (1 - t) * (cssH - 1);
}

export default function SpectrogramView({
  audio,
  getDebug,
  height = 220,
  className = "",
}: SpectrogramViewProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const heatRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const [speedId, setSpeedId] = useState("med");
  const [midiLabel, setMidiLabel] = useState("");
  const intervalMsRef = useRef(
    SPEED_OPTIONS.find((o) => o.id === "med")?.intervalMs ?? 45,
  );
  const getDebugRef = useRef(getDebug);
  getDebugRef.current = getDebug;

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
    const heat = heatRef.current;
    const overlay = overlayRef.current;
    if (!wrap || !heat || !overlay) return;

    let lastColMs = 0;
    let cssW = 0;
    let dpr = 1;

    const resizeCanvases = () => {
      dpr = Math.max(1, window.devicePixelRatio || 1);
      cssW = Math.max(40, wrap.clientWidth);
      for (const canvas of [heat, overlay]) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${height}px`;
      }
      const hctx = heat.getContext("2d");
      if (hctx) {
        hctx.setTransform(1, 0, 0, 1, 0, 0);
        hctx.fillStyle = "#0a0a12";
        hctx.fillRect(0, 0, heat.width, heat.height);
      }
    };

    const appendHeatColumn = () => {
      if (!audio.isRunning()) return;
      const ctx = heat.getContext("2d");
      if (!ctx || cssW < 2) return;

      const mag = audio.getMag();
      const sampleRate = audio.getSampleRate();
      const binHz = sampleRate / (mag.length * 2);
      const minBin = Math.max(1, Math.floor(SPEC_MIN_HZ / binHz));
      const maxBin = Math.min(mag.length - 1, Math.ceil(SPEC_MAX_HZ / binHz));

      let peak = 1e-12;
      for (let k = minBin; k <= maxBin; k++) {
        if (mag[k] > peak) peak = mag[k];
      }

      const bmpW = heat.width;
      const bmpH = heat.height;
      const colW = Math.max(1, Math.round(dpr));

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(heat, colW, 0, bmpW - colW, bmpH, 0, 0, bmpW - colW, bmpH);

      const img = ctx.createImageData(colW, bmpH);
      const data = img.data;
      const logMin = Math.log(SPEC_MIN_HZ);
      const logMax = Math.log(SPEC_MAX_HZ);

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

    const drawOverlay = (now: number) => {
      const ctx = overlay.getContext("2d");
      if (!ctx) return;
      const bmpW = overlay.width;
      const bmpH = overlay.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, bmpW, bmpH);

      const debug = getDebugRef.current?.();
      if (!debug) {
        setMidiLabel((prev) => (prev === "" ? prev : ""));
        return;
      }

      // Onset markers: x from age / scroll speed (1 CSS px per column interval)
      const pxPerMs = dpr / Math.max(1, intervalMsRef.current);
      ctx.strokeStyle = "rgba(80, 255, 120, 0.9)";
      ctx.lineWidth = Math.max(1.5, dpr);
      for (const at of debug.onsetTimes) {
        const age = now - at;
        const x = bmpW - age * pxPerMs;
        if (x < 0 || x > bmpW) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, bmpH);
        ctx.stroke();
      }

      if (debug.frequency !== null && debug.frequency > 0) {
        const y = hzToY(debug.frequency, height) * dpr;
        ctx.strokeStyle = "rgba(255, 70, 70, 0.95)";
        ctx.lineWidth = Math.max(2, dpr * 1.25);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(bmpW, y);
        ctx.stroke();
      }

      const nextLabel = debug.midi !== null ? `MIDI ${debug.midi}` : "";
      setMidiLabel((prev) => (prev === nextLabel ? prev : nextLabel));
    };

    resizeCanvases();

    const unsub = audio.onFrame((now) => {
      if (Math.max(40, wrap.clientWidth) !== cssW) {
        resizeCanvases();
      }
      if (now - lastColMs >= intervalMsRef.current) {
        lastColMs = now;
        appendHeatColumn();
      }
      drawOverlay(now);
    });

    return () => {
      unsub();
    };
  }, [audio, height]);

  return (
    <div
      ref={wrapRef}
      className={`relative min-w-[100px] flex-1 overflow-hidden rounded-md border border-border bg-[#0a0a12] ${className}`}
      style={{ height }}
    >
      <canvas ref={heatRef} className="absolute inset-0 block h-full w-full" />
      <canvas ref={overlayRef} className="absolute inset-0 block h-full w-full" />
      <p className="pointer-events-none absolute bottom-1 left-1 z-10 text-[9px] text-white/45">
        freq ↑{midiLabel ? ` · ${midiLabel}` : ""}
      </p>
      <p className="pointer-events-none absolute bottom-1 right-1 z-10 text-[9px] text-emerald-400/80">
        green=onset · red=pitch
      </p>
      <label className="absolute right-1 top-1 z-10 flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/80">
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
