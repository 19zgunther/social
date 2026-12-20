/** Musical score model: pitches, durations, key/clef/time helpers. */

export type Clef = "treble" | "bass";

export type AccidentalKind = "sharp" | "flat" | "natural" | null;

/** Duration in quarter-note beats (quarter = 1). */
export type DurationBeats = 0.25 | 0.5 | 0.75 | 1 | 1.5 | 2 | 3 | 4;

export type ScoreEvent = {
  id: string;
  kind: "note" | "rest";
  /** MIDI pitch for notes; 0 for rests */
  midi: number;
  /** Staff step relative to bottom staff line (0 = bottom line, 1 = first space, …) */
  staffStep: number;
  accidental: AccidentalKind;
  durationBeats: DurationBeats;
};

export type TimeSignature = {
  numerator: number;
  denominator: number;
};

export type KeyInfo = {
  id: string;
  label: string;
  /** Positive = sharps, negative = flats */
  accidentals: number;
  preferFlats: boolean;
};

export type ScoreSettings = {
  clef: Clef;
  keyId: string;
  timeSignature: TimeSignature;
  bpm: number;
};

export const TIME_SIGNATURE_PRESETS: TimeSignature[] = [
  { numerator: 4, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 2, denominator: 4 },
  { numerator: 6, denominator: 8 },
];

export const MAJOR_KEYS: KeyInfo[] = [
  { id: "C", label: "C major", accidentals: 0, preferFlats: false },
  { id: "G", label: "G major", accidentals: 1, preferFlats: false },
  { id: "D", label: "D major", accidentals: 2, preferFlats: false },
  { id: "A", label: "A major", accidentals: 3, preferFlats: false },
  { id: "E", label: "E major", accidentals: 4, preferFlats: false },
  { id: "B", label: "B major", accidentals: 5, preferFlats: false },
  { id: "F#", label: "F♯ major", accidentals: 6, preferFlats: false },
  { id: "C#", label: "C♯ major", accidentals: 7, preferFlats: false },
  { id: "F", label: "F major", accidentals: -1, preferFlats: true },
  { id: "Bb", label: "B♭ major", accidentals: -2, preferFlats: true },
  { id: "Eb", label: "E♭ major", accidentals: -3, preferFlats: true },
  { id: "Ab", label: "A♭ major", accidentals: -4, preferFlats: true },
  { id: "Db", label: "D♭ major", accidentals: -5, preferFlats: true },
  { id: "Gb", label: "G♭ major", accidentals: -6, preferFlats: true },
  { id: "Cb", label: "C♭ major", accidentals: -7, preferFlats: true },
];

/** Snap targets in quarter-note beats (16th through whole, plus dotted 8th/quarter/half). */
export const DURATION_SNAP_BEATS: DurationBeats[] = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

const NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

/** Letter index C=0 … B=6 for a spelled pitch class name like "C#" or "Bb". */
const LETTER_INDEX: Record<string, number> = {
  C: 0,
  D: 1,
  E: 2,
  F: 3,
  G: 4,
  A: 5,
  B: 6,
};

/** Pitch classes altered by N sharps / flats in the key signature. */
const SHARP_ORDER = [6, 1, 8, 3, 10, 5, 0]; // F C G D A E B as pitch classes
const FLAT_ORDER = [10, 3, 8, 1, 6, 11, 4]; // B E A D G C F

let nextEventId = 1;

export function createEventId(): string {
  nextEventId += 1;
  return `ev-${nextEventId}`;
}

export function getKeyInfo(keyId: string): KeyInfo {
  return MAJOR_KEYS.find((k) => k.id === keyId) ?? MAJOR_KEYS[0];
}

/** Measure length in quarter-note beats. */
export function measureBeats(time: TimeSignature): number {
  return (time.numerator * 4) / time.denominator;
}

export function beatMs(bpm: number): number {
  return 60000 / Math.max(40, Math.min(200, bpm));
}

/**
 * Ms of one metronome pulse.
 * - /4 signatures: pulse = quarter note at BPM
 * - /8 signatures: pulse = eighth note at BPM (BPM counts the click you feel)
 */
export function pulseMs(settings: ScoreSettings): number {
  return beatMs(settings.bpm);
}

/**
 * Ms of one quarter note — used for duration math + playback.
 * In /8 time, BPM is the eighth-note pulse, so a quarter is two pulses.
 */
export function quarterNoteMs(settings: ScoreSettings): number {
  if (settings.timeSignature.denominator === 8) {
    return pulseMs(settings) * 2;
  }
  return pulseMs(settings);
}

export function snapDurationBeats(rawBeats: number): DurationBeats | null {
  // Ignore tiny blips; ~half a 16th or longer can snap to a 16th
  if (rawBeats < 0.1) {
    return null;
  }
  let best: DurationBeats = DURATION_SNAP_BEATS[0];
  let bestDist = Math.abs(rawBeats - best);
  for (const candidate of DURATION_SNAP_BEATS) {
    const dist = Math.abs(rawBeats - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/** Largest snap duration that fits in `maxBeats`. */
export function largestDurationFitting(maxBeats: number): DurationBeats | null {
  let fit: DurationBeats | null = null;
  for (const candidate of DURATION_SNAP_BEATS) {
    if (candidate <= maxBeats + 1e-9) {
      fit = candidate;
    }
  }
  return fit;
}

/** Split a duration across remaining space in the current measure (no ties). */
export function splitDurationAcrossBar(
  durationBeats: DurationBeats,
  positionInMeasure: number,
  measureLen: number,
): DurationBeats[] {
  const parts: DurationBeats[] = [];
  let left = durationBeats;
  let space = measureLen - positionInMeasure;
  while (left > 1e-9) {
    const room = space > 1e-9 ? space : measureLen;
    const take = Math.min(left, room);
    const fit = largestDurationFitting(take);
    if (!fit) {
      break;
    }
    parts.push(fit);
    left -= fit;
    space = measureLen;
  }
  return parts.length > 0 ? parts : [0.25];
}

export function pitchClassInKeySignature(pitchClass: number, key: KeyInfo): boolean {
  const count = Math.abs(key.accidentals);
  if (key.accidentals > 0) {
    return SHARP_ORDER.slice(0, count).includes(pitchClass);
  }
  if (key.accidentals < 0) {
    return FLAT_ORDER.slice(0, count).includes(pitchClass);
  }
  return false;
}

export type SpelledPitch = {
  letter: string;
  accidental: AccidentalKind;
  octave: number;
  staffStep: number;
};

/**
 * Spell a MIDI note for the given clef/key.
 * staffStep: 0 = bottom staff line.
 */
export function spellMidi(midi: number, clef: Clef, key: KeyInfo): SpelledPitch {
  const clamped = Math.max(21, Math.min(108, Math.round(midi)));
  const pitchClass = ((clamped % 12) + 12) % 12;
  const preferFlats = key.preferFlats;
  const name = preferFlats ? NOTE_NAMES_FLAT[pitchClass] : NOTE_NAMES_SHARP[pitchClass];

  let letter = name[0];
  let accidental: AccidentalKind = null;
  if (name.length > 1) {
    accidental = name[1] === "#" ? "sharp" : "flat";
  }

  // Octave from MIDI (C4 = 60)
  const octave = Math.floor(clamped / 12) - 1;

  // If pitch class is in the key signature with the matching accidental, don't draw it again
  if (accidental === "sharp" && pitchClassInKeySignature(pitchClass, key) && key.accidentals > 0) {
    accidental = null;
  } else if (accidental === "flat" && pitchClassInKeySignature(pitchClass, key) && key.accidentals < 0) {
    accidental = null;
  } else if (
    accidental === null &&
    // Natural needed when key alters this letter but MIDI is natural
    letterNeedsNatural(letter, pitchClass, key)
  ) {
    accidental = "natural";
  }

  const staffStep = letterOctaveToStaffStep(letter, octave, clef);
  return { letter, accidental, octave, staffStep };
}

function letterNeedsNatural(letter: string, pitchClass: number, key: KeyInfo): boolean {
  const count = Math.abs(key.accidentals);
  if (key.accidentals > 0) {
    const sharpPcs = SHARP_ORDER.slice(0, count);
    // Natural white notes that would be sharped in key
    const letterToSharpPc: Record<string, number> = {
      F: 6,
      C: 1,
      G: 8,
      D: 3,
      A: 10,
      E: 5,
      B: 0,
    };
    const expected = letterToSharpPc[letter];
    return expected !== undefined && sharpPcs.includes(expected) && pitchClass !== expected;
  }
  if (key.accidentals < 0) {
    const flatPcs = FLAT_ORDER.slice(0, count);
    const letterToFlatPc: Record<string, number> = {
      B: 10,
      E: 3,
      A: 8,
      D: 1,
      G: 6,
      C: 11,
      F: 4,
    };
    const expected = letterToFlatPc[letter];
    return expected !== undefined && flatPcs.includes(expected) && pitchClass !== expected;
  }
  return false;
}

/** Bottom staff line letter+octave for each clef. */
function clefBottomLine(clef: Clef): { letter: string; octave: number } {
  if (clef === "treble") {
    return { letter: "E", octave: 4 };
  }
  return { letter: "G", octave: 2 };
}

export function letterOctaveToStaffStep(letter: string, octave: number, clef: Clef): number {
  const bottom = clefBottomLine(clef);
  const letterIdx = LETTER_INDEX[letter] ?? 0;
  const bottomIdx = LETTER_INDEX[bottom.letter] ?? 0;
  return letterIdx - bottomIdx + (octave - bottom.octave) * 7;
}

/** Sharp/flat staff steps for key signature glyphs (relative to bottom line). */
export function keySignatureStaffSteps(clef: Clef, key: KeyInfo): { kind: "sharp" | "flat"; staffStep: number }[] {
  const count = Math.abs(key.accidentals);
  const result: { kind: "sharp" | "flat"; staffStep: number }[] = [];
  if (key.accidentals > 0) {
    // Treble sharp positions (F5, C5, G5, D5, A4, E5, B4) as staff steps from E4 bottom
    const trebleSharps = [8, 5, 9, 6, 3, 7, 4];
    // Bass: F3, C3, G3, D3, A2, E3, B2 from G2 bottom → steps
    const bassSharps = [6, 3, 7, 4, 1, 5, 2];
    const steps = clef === "treble" ? trebleSharps : bassSharps;
    for (let i = 0; i < count; i++) {
      result.push({ kind: "sharp", staffStep: steps[i] });
    }
  } else if (key.accidentals < 0) {
    const trebleFlats = [4, 7, 3, 6, 2, 5, 1];
    const bassFlats = [2, 5, 1, 4, 0, 3, -1];
    const steps = clef === "treble" ? trebleFlats : bassFlats;
    for (let i = 0; i < count; i++) {
      result.push({ kind: "flat", staffStep: steps[i] });
    }
  }
  return result;
}

export function makeNoteEvent(
  midi: number,
  durationBeats: DurationBeats,
  clef: Clef,
  key: KeyInfo,
): ScoreEvent {
  const spelled = spellMidi(midi, clef, key);
  return {
    id: createEventId(),
    kind: "note",
    midi,
    staffStep: spelled.staffStep,
    accidental: spelled.accidental,
    durationBeats,
  };
}

export function makeRestEvent(durationBeats: DurationBeats): ScoreEvent {
  return {
    id: createEventId(),
    kind: "rest",
    midi: 0,
    staffStep: 4,
    accidental: null,
    durationBeats,
  };
}

/** Whether a duration uses a filled note head (quarter and shorter). */
export function isFilledHead(durationBeats: DurationBeats): boolean {
  return durationBeats <= 1.5;
}

/** Stem flags: 16th → 2, 8th / dotted 8th → 1, longer → 0. */
export function stemFlagCount(durationBeats: DurationBeats): number {
  const base = baseDurationBeats(durationBeats);
  if (base <= 0.25) return 2;
  if (base <= 0.5) return 1;
  return 0;
}

export function isDotted(durationBeats: DurationBeats): boolean {
  return durationBeats === 0.75 || durationBeats === 1.5 || durationBeats === 3;
}

/** Base undotted duration for drawing (strip the dot). */
export function baseDurationBeats(durationBeats: DurationBeats): DurationBeats {
  if (durationBeats === 0.75) return 0.5;
  if (durationBeats === 1.5) return 1;
  if (durationBeats === 3) return 2;
  return durationBeats;
}
