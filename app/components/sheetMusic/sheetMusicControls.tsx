"use client";

import type { ChangeEvent } from "react";
import {
  MAJOR_KEYS,
  TIME_SIGNATURE_PRESETS,
  type ScoreSettings,
  type TimeSignature,
} from "./sheetMusicModel";

type SheetMusicControlsProps = {
  settings: ScoreSettings;
  disabled?: boolean;
  onChange: (next: ScoreSettings) => void;
};

const BPM_OPTIONS = Array.from({ length: 21 }, (_, i) => 50 + i * 5);

function timeKey(time: TimeSignature): string {
  return `${time.numerator}/${time.denominator}`;
}

function nearestBpmOption(bpm: number): number {
  let best = BPM_OPTIONS[0];
  let bestDist = Math.abs(bpm - best);
  for (const option of BPM_OPTIONS) {
    const dist = Math.abs(bpm - option);
    if (dist < bestDist) {
      best = option;
      bestDist = dist;
    }
  }
  return best;
}

export default function SheetMusicControls({
  settings,
  disabled = false,
  onChange,
}: SheetMusicControlsProps) {
  const onClefChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onChange({
      ...settings,
      clef: event.target.value === "bass" ? "bass" : "treble",
    });
  };
  const onKeyChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onChange({ ...settings, keyId: event.target.value });
  };
  const onTimeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const [num, den] = event.target.value.split("/").map(Number);
    onChange({
      ...settings,
      timeSignature: { numerator: num, denominator: den },
    });
  };
  const onBpmChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value)) return;
    onChange({ ...settings, bpm: value });
  };

  const selectClass =
    "min-h-11 w-full min-w-0 rounded-lg border border-border bg-surface px-2 text-sm text-foreground disabled:opacity-60";
  const bpmValue = BPM_OPTIONS.includes(settings.bpm)
    ? settings.bpm
    : nearestBpmOption(settings.bpm);

  return (
    <div className="grid grid-cols-4 gap-2">
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Clef
        <select
          className={selectClass}
          disabled={disabled}
          value={settings.clef}
          onChange={onClefChange}
        >
          <option value="treble">Treble</option>
          <option value="bass">Bass</option>
        </select>
      </label>

      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Key
        <select
          className={selectClass}
          disabled={disabled}
          value={settings.keyId}
          onChange={onKeyChange}
        >
          {MAJOR_KEYS.map((key) => (
            <option key={key.id} value={key.id}>
              {key.label}
            </option>
          ))}
        </select>
      </label>

      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Time
        <select
          className={selectClass}
          disabled={disabled}
          value={timeKey(settings.timeSignature)}
          onChange={onTimeChange}
        >
          {TIME_SIGNATURE_PRESETS.map((time) => (
            <option key={timeKey(time)} value={timeKey(time)}>
              {timeKey(time)}
            </option>
          ))}
        </select>
      </label>

      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Tempo
        <select
          className={selectClass}
          disabled={disabled}
          value={bpmValue}
          onChange={onBpmChange}
        >
          {BPM_OPTIONS.map((bpm) => (
            <option key={bpm} value={bpm}>
              {bpm}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
