/** Scale recipes for ground-truth scale recording (dev tuning). */

import { MAJOR_KEYS, getKeyInfo } from "./sheetMusicModel";

const KEY_PITCH_CLASS: Record<string, number> = {
  C: 0,
  G: 7,
  D: 2,
  A: 9,
  E: 4,
  B: 11,
  "F#": 6,
  "C#": 1,
  F: 5,
  Bb: 10,
  Eb: 3,
  Ab: 8,
  Db: 1,
  Gb: 6,
  Cb: 11,
};

const MAJOR_ASC_INTERVALS = [0, 2, 4, 5, 7, 9, 11, 12] as const;

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** Guitar-friendly tonic around C4–B4 (matches typical open/high-string scales). */
export function startMidiForKey(keyId: string): number {
  const pc = KEY_PITCH_CLASS[keyId] ?? 0;
  return 60 + pc;
}

export function majorScaleAscendingOneOctave(startMidi: number): number[] {
  return MAJOR_ASC_INTERVALS.map((semitone) => startMidi + semitone);
}

export function expectedScaleMidis(keyId: string): {
  keyId: string;
  scaleType: "major";
  direction: "ascending";
  startMidi: number;
  expectedMidis: number[];
} {
  const key = getKeyInfo(keyId);
  const startMidi = startMidiForKey(key.id);
  return {
    keyId: key.id,
    scaleType: "major",
    direction: "ascending",
    startMidi,
    expectedMidis: majorScaleAscendingOneOctave(startMidi),
  };
}

export function midiLabel(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

export const SCALE_KEY_OPTIONS = MAJOR_KEYS.map((k) => ({
  id: k.id,
  label: k.label,
}));
