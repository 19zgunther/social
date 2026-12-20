"use client";

import { useEffect, useRef } from "react";
import type { ScoreEvent, ScoreSettings } from "./sheetMusicModel";
import {
  computeSheetLayout,
  renderSheetMusic,
  syncCanvasBackingStore,
  type SheetMusicTheme,
} from "./sheetMusicRender";

type SheetMusicCanvasProps = {
  events: ScoreEvent[];
  settings: ScoreSettings;
};

/** Always ink-on-paper, independent of app theme. */
const SHEET_THEME: SheetMusicTheme = {
  foreground: "#111111",
  muted: "#555555",
  accent: "#111111",
  surface: "#ffffff",
  bg: "#ffffff",
};

export default function SheetMusicCanvas({ events, settings }: SheetMusicCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const draw = () => {
      const cssWidth = Math.max(280, container.clientWidth);
      const layout = computeSheetLayout(events, settings, cssWidth);
      const ctx = syncCanvasBackingStore(canvas, layout.width, layout.height);
      if (!ctx) return;
      renderSheetMusic(ctx, layout, settings, SHEET_THEME);
    };

    draw();

    const observer = new ResizeObserver(() => {
      draw();
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [events, settings]);

  return (
    <div
      ref={containerRef}
      className="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-white"
    >
      <canvas ref={canvasRef} className="block w-full" />
    </div>
  );
}
