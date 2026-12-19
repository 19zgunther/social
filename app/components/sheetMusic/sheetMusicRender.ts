import {
  baseDurationBeats,
  isDotted,
  isFilledHead,
  keySignatureStaffSteps,
  measureBeats,
  stemFlagCount,
  type Clef,
  type KeyInfo,
  type ScoreEvent,
  type ScoreSettings,
  type TimeSignature,
  getKeyInfo,
} from "./sheetMusicModel";

export type SheetMusicTheme = {
  foreground: string;
  muted: string;
  accent: string;
  surface: string;
  bg: string;
};

export type SheetMusicLayout = {
  width: number;
  height: number;
  systems: SystemLayout[];
};

type SystemLayout = {
  y: number;
  staffTop: number;
  lineGap: number;
  events: PlacedEvent[];
  barlines: number[];
};

type PlacedEvent = {
  event: ScoreEvent;
  x: number;
};

const LEFT_MARGIN = 16;
const RIGHT_MARGIN = 16;
const TOP_MARGIN = 28;
const SYSTEM_GAP = 56;
const LINE_GAP = 10;
const NOTE_SLOT = 28;
const CLEF_WIDTH = 36;
const KEY_SLOT = 12;
const TIME_WIDTH = 28;

export function syncCanvasBackingStore(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
): CanvasRenderingContext2D | null {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
  canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function computeSheetLayout(
  events: ScoreEvent[],
  settings: ScoreSettings,
  cssWidth: number,
): SheetMusicLayout {
  const key = getKeyInfo(settings.keyId);
  const measureLen = measureBeats(settings.timeSignature);
  const lineGap = LINE_GAP;
  const staffHeight = lineGap * 4;
  const contentLeft =
    LEFT_MARGIN +
    CLEF_WIDTH +
    Math.abs(key.accidentals) * KEY_SLOT +
    TIME_WIDTH +
    8;
  const contentRight = Math.max(contentLeft + NOTE_SLOT, cssWidth - RIGHT_MARGIN);

  const systems: SystemLayout[] = [];
  let systemY = TOP_MARGIN;
  let cursorX = contentLeft;
  let positionInMeasure = 0;
  let current: SystemLayout = {
    y: systemY,
    staffTop: systemY,
    lineGap,
    events: [],
    barlines: [],
  };

  const pushSystem = () => {
    systems.push(current);
    systemY += staffHeight + SYSTEM_GAP;
    current = {
      y: systemY,
      staffTop: systemY,
      lineGap,
      events: [],
      barlines: [],
    };
    cursorX = contentLeft;
  };

  for (const event of events) {
    if (cursorX + NOTE_SLOT > contentRight && current.events.length > 0) {
      pushSystem();
    }

    current.events.push({ event, x: cursorX });
    cursorX += NOTE_SLOT;
    positionInMeasure += event.durationBeats;

    if (positionInMeasure >= measureLen - 1e-9) {
      current.barlines.push(cursorX - NOTE_SLOT / 2 + 10);
      positionInMeasure = Math.max(0, positionInMeasure - measureLen);
      // Allow wrapping after barline
      if (cursorX + NOTE_SLOT > contentRight) {
        pushSystem();
      }
    }
  }

  systems.push(current);
  const height = systemY + staffHeight + TOP_MARGIN;
  return { width: cssWidth, height: Math.max(height, staffHeight + TOP_MARGIN * 2), systems };
}

export function renderSheetMusic(
  ctx: CanvasRenderingContext2D,
  layout: SheetMusicLayout,
  settings: ScoreSettings,
  theme: SheetMusicTheme,
): void {
  const key = getKeyInfo(settings.keyId);
  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, layout.width, layout.height);

  for (const system of layout.systems) {
    drawStaff(ctx, system, layout.width, theme);
    drawClef(ctx, system, settings.clef, theme);
    drawKeySignature(ctx, system, settings.clef, key, theme);
    drawTimeSignature(ctx, system, settings.timeSignature, key, theme);
    for (const barX of system.barlines) {
      drawBarline(ctx, system, barX, theme);
    }
    for (const placed of system.events) {
      if (placed.event.kind === "rest") {
        drawRest(ctx, system, placed.x, placed.event, theme);
      } else {
        drawNote(ctx, system, placed.x, placed.event, theme);
      }
    }
  }
}

function drawStaff(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  width: number,
  theme: SheetMusicTheme,
): void {
  ctx.strokeStyle = theme.foreground;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const y = system.staffTop + i * system.lineGap;
    ctx.moveTo(LEFT_MARGIN, y);
    ctx.lineTo(width - RIGHT_MARGIN, y);
  }
  ctx.stroke();
}

function staffY(system: SystemLayout, staffStep: number): number {
  // staffStep 0 = bottom line = line index 4
  return system.staffTop + (4 - staffStep / 2) * system.lineGap;
}

function drawClef(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  clef: Clef,
  theme: SheetMusicTheme,
): void {
  ctx.fillStyle = theme.foreground;
  ctx.strokeStyle = theme.foreground;
  ctx.lineWidth = 2;
  const x = LEFT_MARGIN + 8;
  if (clef === "treble") {
    // Simplified G-clef: spiral-ish path centered on G line (staffStep 4)
    const gY = staffY(system, 4);
    ctx.beginPath();
    ctx.moveTo(x + 10, gY + 28);
    ctx.quadraticCurveTo(x - 4, gY + 10, x + 12, gY - 8);
    ctx.quadraticCurveTo(x + 28, gY - 28, x + 14, gY - 36);
    ctx.quadraticCurveTo(x - 2, gY - 28, x + 8, gY - 8);
    ctx.quadraticCurveTo(x + 22, gY + 10, x + 6, gY + 22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 10, gY, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 10, gY + 30, 3, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Simplified F-clef: two dots + curve on F line (staffStep 6)
    const fY = staffY(system, 6);
    ctx.beginPath();
    ctx.arc(x + 8, fY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + 14, fY);
    ctx.quadraticCurveTo(x + 28, fY + 4, x + 22, fY + 18);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 22, fY - 6, 2.5, 0, Math.PI * 2);
    ctx.arc(x + 22, fY + 6, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawKeySignature(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  clef: Clef,
  key: KeyInfo,
  theme: SheetMusicTheme,
): void {
  const glyphs = keySignatureStaffSteps(clef, key);
  let x = LEFT_MARGIN + CLEF_WIDTH;
  ctx.fillStyle = theme.foreground;
  ctx.strokeStyle = theme.foreground;
  ctx.font = "bold 16px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const glyph of glyphs) {
    const y = staffY(system, glyph.staffStep);
    if (glyph.kind === "sharp") {
      ctx.fillText("♯", x, y);
    } else {
      ctx.fillText("♭", x, y);
    }
    x += KEY_SLOT;
  }
}

function drawTimeSignature(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  time: TimeSignature,
  key: KeyInfo,
  theme: SheetMusicTheme,
): void {
  const x =
    LEFT_MARGIN + CLEF_WIDTH + Math.abs(key.accidentals) * KEY_SLOT + TIME_WIDTH / 2;
  ctx.fillStyle = theme.foreground;
  ctx.font = "bold 18px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const mid = system.staffTop + system.lineGap * 2;
  ctx.fillText(String(time.numerator), x, mid - system.lineGap);
  ctx.fillText(String(time.denominator), x, mid + system.lineGap);
}

function drawBarline(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  x: number,
  theme: SheetMusicTheme,
): void {
  ctx.strokeStyle = theme.foreground;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, system.staffTop);
  ctx.lineTo(x, system.staffTop + system.lineGap * 4);
  ctx.stroke();
}

function drawLedgerLines(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  x: number,
  staffStep: number,
  theme: SheetMusicTheme,
): void {
  ctx.strokeStyle = theme.foreground;
  ctx.lineWidth = 1.25;
  const halfW = 10;
  // Lines below staff: even steps < 0
  if (staffStep < 0) {
    for (let lineStep = -2; lineStep >= staffStep; lineStep -= 2) {
      const y = staffY(system, lineStep);
      ctx.beginPath();
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
      ctx.stroke();
    }
  }
  // Lines above staff: even steps > 8
  if (staffStep > 8) {
    for (let lineStep = 10; lineStep <= staffStep; lineStep += 2) {
      const y = staffY(system, lineStep);
      ctx.beginPath();
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
      ctx.stroke();
    }
  }
}

function drawAccidental(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  kind: ScoreEvent["accidental"],
  theme: SheetMusicTheme,
): void {
  if (!kind) return;
  ctx.fillStyle = theme.foreground;
  ctx.font = "bold 14px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const glyph = kind === "sharp" ? "♯" : kind === "flat" ? "♭" : "♮";
  ctx.fillText(glyph, x - 14, y);
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  x: number,
  event: ScoreEvent,
  theme: SheetMusicTheme,
): void {
  const y = staffY(system, event.staffStep);
  drawLedgerLines(ctx, system, x, event.staffStep, theme);
  drawAccidental(ctx, x, y, event.accidental, theme);

  const filled = isFilledHead(event.durationBeats);
  const base = baseDurationBeats(event.durationBeats);
  const stemUp = event.staffStep < 4;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.2);
  ctx.beginPath();
  ctx.ellipse(0, 0, 6.5, 5, 0, 0, Math.PI * 2);
  if (filled) {
    ctx.fillStyle = theme.foreground;
    ctx.fill();
  } else {
    ctx.strokeStyle = theme.foreground;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    if (base >= 4) {
      // whole note: thicker hollow
    } else {
      // half note hollow already
    }
  }
  ctx.restore();

  // Stem (not for whole notes)
  if (base < 4) {
    ctx.strokeStyle = theme.foreground;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (stemUp) {
      ctx.moveTo(x + 6, y);
      ctx.lineTo(x + 6, y - 28);
    } else {
      ctx.moveTo(x - 6, y);
      ctx.lineTo(x - 6, y + 28);
    }
    ctx.stroke();

    const flags = stemFlagCount(event.durationBeats);
    for (let f = 0; f < flags; f++) {
      const offset = f * 6;
      ctx.beginPath();
      if (stemUp) {
        ctx.moveTo(x + 6, y - 28 + offset);
        ctx.quadraticCurveTo(x + 18, y - 22 + offset, x + 10, y - 12 + offset);
      } else {
        ctx.moveTo(x - 6, y + 28 - offset);
        ctx.quadraticCurveTo(x - 18, y + 22 - offset, x - 10, y + 12 - offset);
      }
      ctx.stroke();
    }
  }

  if (isDotted(event.durationBeats)) {
    ctx.fillStyle = theme.foreground;
    ctx.beginPath();
    ctx.arc(x + 12, y, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawRest(
  ctx: CanvasRenderingContext2D,
  system: SystemLayout,
  x: number,
  event: ScoreEvent,
  theme: SheetMusicTheme,
): void {
  const midY = staffY(system, 4);
  ctx.fillStyle = theme.foreground;
  ctx.strokeStyle = theme.foreground;
  const base = baseDurationBeats(event.durationBeats);

  if (base >= 4) {
    // Whole rest: hanging from second line from top
    const y = system.staffTop + system.lineGap;
    ctx.fillRect(x - 6, y, 12, 5);
  } else if (base >= 2) {
    // Half rest: sitting on middle line
    const y = system.staffTop + system.lineGap * 2;
    ctx.fillRect(x - 6, y - 5, 12, 5);
  } else if (base >= 1) {
    // Quarter rest: zigzag
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, midY - 14);
    ctx.lineTo(x + 6, midY - 6);
    ctx.lineTo(x - 4, midY + 2);
    ctx.lineTo(x + 6, midY + 10);
    ctx.lineTo(x, midY + 14);
    ctx.stroke();
  } else if (base >= 0.5) {
    // Eighth rest
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, midY - 8, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + 2, midY - 8);
    ctx.lineTo(x - 4, midY + 12);
    ctx.stroke();
  } else {
    // Sixteenth rest (two hooks)
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, midY - 10, 2.5, 0, Math.PI * 2);
    ctx.arc(x - 1, midY - 2, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + 2, midY - 10);
    ctx.lineTo(x - 5, midY + 12);
    ctx.stroke();
  }

  if (isDotted(event.durationBeats)) {
    ctx.beginPath();
    ctx.arc(x + 12, midY, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}
