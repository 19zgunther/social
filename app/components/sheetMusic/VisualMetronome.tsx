"use client";

import { useEffect, useRef } from "react";

type VisualMetronomeProps = {
  /** Session start timestamp (performance.now) while running */
  metroStartMs: number;
  /** Duration of one visual pulse in ms */
  pulseDurationMs: number;
  /** Beat index within the measure (0-based) — for label only */
  beatIndex: number;
  beatsPerMeasure: number;
  bpm: number;
  running: boolean;
  countingIn?: boolean;
  flash?: boolean;
};

const CSS_W = 160;
const CSS_H = 220;

function syncCanvas(
  canvas: HTMLCanvasElement,
  cssW: number,
  cssH: number,
): CanvasRenderingContext2D | null {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Map BPM 40–208 → weight position along rod (0 = top/slow, 1 = bottom/fast). */
function weightTFromBpm(bpm: number): number {
  const clamped = Math.max(40, Math.min(208, bpm));
  return (clamped - 40) / (208 - 40);
}

function drawMetronome(
  ctx: CanvasRenderingContext2D,
  opts: {
    swingT: number;
    bpm: number;
    running: boolean;
    flash: boolean;
    countingIn: boolean;
  },
): void {
  const { swingT, bpm, running, flash, countingIn } = opts;
  const w = CSS_W;
  const h = CSS_H;

  ctx.clearRect(0, 0, w, h);

  const topY = 18;
  const bottomY = h - 22;
  const topHalf = 28;
  const bottomHalf = 68;
  const cx = w / 2;

  const woodDark = "#4a2f1c";
  const woodMid = "#6b4423";
  const woodLight = "#8b5a2b";
  const faceBlack = flash ? (countingIn ? "#2a1a12" : "#1a1210") : "#0c0c0c";

  ctx.fillStyle = woodDark;
  ctx.beginPath();
  ctx.moveTo(cx - bottomHalf - 8, bottomY);
  ctx.lineTo(cx - topHalf - 4, topY);
  ctx.lineTo(cx - topHalf, topY);
  ctx.lineTo(cx - bottomHalf, bottomY);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx + bottomHalf, bottomY);
  ctx.lineTo(cx + topHalf, topY);
  ctx.lineTo(cx + topHalf + 4, topY);
  ctx.lineTo(cx + bottomHalf + 8, bottomY);
  ctx.closePath();
  ctx.fill();

  const bodyGrad = ctx.createLinearGradient(cx - bottomHalf, topY, cx + bottomHalf, bottomY);
  bodyGrad.addColorStop(0, woodLight);
  bodyGrad.addColorStop(0.45, woodMid);
  bodyGrad.addColorStop(1, woodDark);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(cx - topHalf, topY);
  ctx.lineTo(cx + topHalf, topY);
  ctx.lineTo(cx + bottomHalf, bottomY);
  ctx.lineTo(cx - bottomHalf, bottomY);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#2c1810";
  ctx.lineWidth = 2;
  ctx.stroke();

  const faceTop = topY + 14;
  const faceBottom = bottomY - 28;
  const faceTopHalf = 18;
  const faceBottomHalf = 48;
  ctx.fillStyle = faceBlack;
  ctx.beginPath();
  ctx.moveTo(cx - faceTopHalf, faceTop);
  ctx.lineTo(cx + faceTopHalf, faceTop);
  ctx.lineTo(cx + faceBottomHalf, faceBottom);
  ctx.lineTo(cx - faceBottomHalf, faceBottom);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = flash ? "#d4a017" : "#a07840";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const scaleTop = faceTop + 8;
  const scaleBottom = faceBottom - 10;
  const scaleW = 14;
  ctx.fillStyle = "#f2efe8";
  ctx.fillRect(cx - scaleW / 2, scaleTop, scaleW, scaleBottom - scaleTop);

  ctx.fillStyle = "#222";
  ctx.font = "6px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const marks = [40, 60, 80, 100, 120, 144, 168, 208];
  for (const mark of marks) {
    const t = weightTFromBpm(mark);
    const y = scaleTop + t * (scaleBottom - scaleTop);
    ctx.fillText(String(mark), cx, y);
  }

  ctx.fillStyle = "#c8c0b4";
  ctx.font = "italic 7px Georgia, serif";
  const labels: { bpm: number; text: string; side: "left" | "right" }[] = [
    { bpm: 50, text: "Largo", side: "left" },
    { bpm: 72, text: "Adagio", side: "right" },
    { bpm: 92, text: "Andante", side: "left" },
    { bpm: 114, text: "Moderato", side: "right" },
    { bpm: 144, text: "Allegro", side: "left" },
    { bpm: 188, text: "Presto", side: "right" },
  ];
  for (const label of labels) {
    const t = weightTFromBpm(label.bpm);
    const y = scaleTop + t * (scaleBottom - scaleTop);
    if (label.side === "left") {
      ctx.textAlign = "right";
      ctx.fillText(label.text, cx - scaleW / 2 - 4, y);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(label.text, cx + scaleW / 2 + 4, y);
    }
  }

  const pivotX = cx;
  const pivotY = faceBottom - 4;
  const maxAngle = (22 * Math.PI) / 180;
  const angle = running ? maxAngle * Math.cos(Math.PI * swingT) : 0;

  const rodLen = scaleBottom - scaleTop - 4;
  const weightAlong = 0.12 + (1 - weightTFromBpm(bpm)) * 0.72;

  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate(angle);

  ctx.strokeStyle = "#c0c4ca";
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -rodLen);
  ctx.stroke();

  const wy = -rodLen * weightAlong;
  ctx.fillStyle = flash ? "#e8ecf0" : "#b8bec6";
  ctx.strokeStyle = "#6a7078";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-9, wy - 10);
  ctx.lineTo(9, wy - 10);
  ctx.lineTo(11, wy + 10);
  ctx.lineTo(-11, wy + 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#888";
  ctx.beginPath();
  ctx.arc(0, wy, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  ctx.fillStyle = "#9aa0a8";
  ctx.beginPath();
  ctx.arc(pivotX, pivotY, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = woodDark;
  ctx.fillRect(cx - bottomHalf - 4, bottomY, bottomHalf * 2 + 8, 10);
  ctx.fillRect(cx - bottomHalf - 2, bottomY + 8, 14, 6);
  ctx.fillRect(cx + bottomHalf - 12, bottomY + 8, 14, 6);

  ctx.fillStyle = "#d4a017";
  ctx.beginPath();
  ctx.moveTo(cx, bottomY - 22);
  ctx.lineTo(cx + 7, bottomY - 16);
  ctx.lineTo(cx, bottomY - 10);
  ctx.lineTo(cx - 7, bottomY - 16);
  ctx.closePath();
  ctx.fill();
}

export default function VisualMetronome({
  metroStartMs,
  pulseDurationMs,
  beatIndex,
  beatsPerMeasure,
  bpm,
  running,
  countingIn = false,
  flash = false,
}: VisualMetronomeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    metroStartMs,
    pulseDurationMs,
    bpm,
    running,
    countingIn,
    flash,
  });
  propsRef.current = {
    metroStartMs,
    pulseDurationMs,
    bpm,
    running,
    countingIn,
    flash,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = syncCanvas(canvas, CSS_W, CSS_H);
    if (!ctx) return;

    let rafId = 0;
    const frame = () => {
      const p = propsRef.current;
      let swingT = 0;
      if (p.running && p.pulseDurationMs > 0) {
        swingT = (performance.now() - p.metroStartMs) / p.pulseDurationMs;
      }
      drawMetronome(ctx, {
        swingT,
        bpm: p.bpm,
        running: p.running,
        flash: p.flash,
        countingIn: p.countingIn,
      });
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="flex flex-col items-center gap-2">
      <canvas
        ref={canvasRef}
        className="block"
        width={CSS_W}
        height={CSS_H}
        aria-hidden
      />
      <p className="text-xs text-muted">
        {!running
          ? "Metronome idle"
          : countingIn
            ? `Count-in ${beatIndex + 1} / ${beatsPerMeasure}`
            : `Beat ${beatIndex + 1} / ${beatsPerMeasure}`}
      </p>
    </div>
  );
}
