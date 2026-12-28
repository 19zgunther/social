"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { StopIcon, TunerIcon } from "@/app/components/Icons";
import BackButton from "@/app/components/utils/BackButton";
import { useSwipeBackOverride } from "@/app/components/utils/useTabNavigation";
import { Button } from "@/app/ui-components";

type NoteName = "C" | "D" | "E" | "F" | "G" | "A" | "B";
type ToneMode = "piano" | "sine";

type TunerNote = {
  id: string;
  name: NoteName;
  octave: number;
  hz: number;
};

type TunerPageProps = {
  onBack: () => void;
  swipeBackOverrideRef: MutableRefObject<(() => void) | null>;
  isActive?: boolean;
};

type AudioSessionNavigator = Navigator & {
  audioSession?: { type: string };
};

const REPEAT_INTERVAL_MS = 5000;
const NOTE_DECAY_SEC = 3.8;
const OCTAVES = [2, 3, 4, 5] as const;
const NOTE_NAMES: NoteName[] = ["C", "D", "E", "F", "G", "A", "B"];

const SEMITONE_OFFSET: Record<NoteName, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function makeNote(name: NoteName, octave: number): TunerNote {
  const midi = (octave + 1) * 12 + SEMITONE_OFFSET[name];
  const hz = 440 * 2 ** ((midi - 69) / 12);
  return { id: `${name}${octave}`, name, octave, hz };
}

const VIOLIN_STRINGS: TunerNote[] = [
  makeNote("G", 3),
  makeNote("D", 4),
  makeNote("A", 4),
  makeNote("E", 5),
];

const GUITAR_STRINGS: TunerNote[] = [
  makeNote("E", 2),
  makeNote("A", 2),
  makeNote("D", 3),
  makeNote("G", 3),
  makeNote("B", 3),
  makeNote("E", 4),
];

const NOTES_BY_OCTAVE: Record<number, TunerNote[]> = {
  2: NOTE_NAMES.map((name) => makeNote(name, 2)),
  3: NOTE_NAMES.map((name) => makeNote(name, 3)),
  4: NOTE_NAMES.map((name) => makeNote(name, 4)),
  5: NOTE_NAMES.map((name) => makeNote(name, 5)),
};

/** Harmonic partials with faster upper-harmonic decay for a clean piano-like strike. */
const PIANO_PARTIALS: { ratio: number; amp: number; decaySec: number }[] = [
  { ratio: 1, amp: 0.56, decaySec: NOTE_DECAY_SEC },
  { ratio: 2, amp: 0.27, decaySec: 2.6 },
  { ratio: 3, amp: 0.14, decaySec: 1.7 },
  { ratio: 4, amp: 0.07, decaySec: 1.1 },
  { ratio: 5, amp: 0.035, decaySec: 0.7 },
  { ratio: 6, amp: 0.018, decaySec: 0.45 },
];

function startVoice(ctx: AudioContext, hz: number, mode: ToneMode): () => void {
  const now = ctx.currentTime + 0.005;
  const master = ctx.createGain();
  const initialGain = mode === "piano" ? 0.55 : 0.36;
  master.gain.setValueAtTime(initialGain, now);
  master.connect(ctx.destination);

  const oscillators: OscillatorNode[] = [];

  if (mode === "sine") {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(hz, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(1, now + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, now + NOTE_DECAY_SEC);

    osc.connect(env);
    env.connect(master);
    osc.start(now);
    oscillators.push(osc);
  } else {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.setValueAtTime(0.7, now);
    filter.frequency.setValueAtTime(Math.min(7200, hz * 8), now);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(400, Math.min(3600, hz * 2.4)),
      now + 1.4,
    );
    filter.connect(master);

    const nyquistLimit = ctx.sampleRate * 0.45;
    for (const partial of PIANO_PARTIALS) {
      const partialHz = hz * partial.ratio;
      if (partialHz >= nyquistLimit) {
        continue;
      }
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(partialHz, now);

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(partial.amp, now + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, now + partial.decaySec);

      osc.connect(env);
      env.connect(filter);
      osc.start(now);
      oscillators.push(osc);
    }
  }

  let cleanedUp = false;
  const cleanupNodes = () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    for (const osc of oscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Context may already be closed.
      }
    }
    try {
      master.disconnect();
    } catch {
      // Already disconnected.
    }
  };

  let fadeTimer: number | null = null;
  const naturalEndTimer = window.setTimeout(
    cleanupNodes,
    (NOTE_DECAY_SEC + 0.15) * 1000,
  );

  let stopping = false;
  return () => {
    if (stopping || cleanedUp) {
      return;
    }
    stopping = true;
    window.clearTimeout(naturalEndTimer);
    if (fadeTimer !== null) {
      window.clearTimeout(fadeTimer);
    }
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
      master.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      fadeTimer = window.setTimeout(cleanupNodes, 70);
    } catch {
      cleanupNodes();
    }
  };
}

function NoteTileButton({
  note,
  isSelected,
  onSelect,
}: {
  note: TunerNote;
  isSelected: boolean;
  onSelect: (note: TunerNote) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={() => onSelect(note)}
      className={`flex flex-col items-center justify-center rounded-xl border py-3 transition ${
        isSelected
          ? "border-accent bg-accent text-on-accent"
          : "border-border bg-surface text-foreground hover:bg-border/30"
      }`}
    >
      <span className="text-lg font-bold leading-tight">{note.id}</span>
      <span
        className={`mt-0.5 font-mono text-[11px] ${
          isSelected ? "text-on-accent/80" : "text-muted"
        }`}
      >
        {Math.round(note.hz)} Hz
      </span>
    </button>
  );
}

export default function TunerPage({
  onBack,
  swipeBackOverrideRef,
  isActive = true,
}: TunerPageProps) {
  const [activeNote, setActiveNote] = useState<TunerNote | null>(null);
  const [wasActive, setWasActive] = useState(isActive);
  const [selectedOctave, setSelectedOctave] = useState<number>(4);
  const [toneMode, setToneMode] = useState<ToneMode>("piano");
  const [pulseKey, setPulseKey] = useState(0);

  if (wasActive !== isActive) {
    setWasActive(isActive);
    if (!isActive) {
      setActiveNote(null);
    }
  }

  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const repeatTimerRef = useRef<number | null>(null);
  const activeNoteRef = useRef<TunerNote | null>(null);
  const toneModeRef = useRef<ToneMode>("piano");
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);

  const stopAudioOnly = useCallback(() => {
    const { audioSession } = navigator as AudioSessionNavigator;
    if (audioSession?.type === "playback") {
      audioSession.type = "auto";
    }
    silentAudioRef.current?.pause();
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
    if (stopVoiceRef.current) {
      stopVoiceRef.current();
      stopVoiceRef.current = null;
    }
    activeNoteRef.current = null;
  }, []);

  const stopPlayback = useCallback(() => {
    stopAudioOnly();
    setActiveNote(null);
  }, [stopAudioOnly]);

  const triggerStrike = useCallback((note: TunerNote, mode: ToneMode) => {
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") {
      ctx = new AudioContext();
      audioCtxRef.current = ctx;
    }

    if (stopVoiceRef.current) {
      stopVoiceRef.current();
      stopVoiceRef.current = null;
    }

    const playNow = () => {
      if (activeNoteRef.current?.id !== note.id) {
        return;
      }
      if (!ctx || ctx.state === "closed") {
        return;
      }
      stopVoiceRef.current = startVoice(ctx, note.hz, mode);
      setPulseKey((previous) => previous + 1);
    };

    if (ctx.state === "suspended") {
      void ctx.resume().then(playNow).catch(() => undefined);
      return;
    }
    playNow();
  }, []);

  const startRepeatingNote = useCallback(
    (note: TunerNote, mode: ToneMode) => {
      if (repeatTimerRef.current !== null) {
        window.clearInterval(repeatTimerRef.current);
        repeatTimerRef.current = null;
      }
      activeNoteRef.current = note;
      setActiveNote(note);

      // iOS mutes Web Audio in silent mode unless the session is media playback.
      const { audioSession } = navigator as AudioSessionNavigator;
      if (audioSession) {
        try {
          audioSession.type = "playback";
        } catch {
          // Keep the default session if this type is unsupported.
        }
      } else if (
        /iP(hone|od|ad)/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
      ) {
        // Older iOS: a looping silent media element switches the session to playback.
        if (!silentAudioRef.current) {
          const sampleRate = 8000;
          const dataSize = sampleRate * 2;
          const wav = new DataView(new ArrayBuffer(44 + dataSize));
          wav.setUint32(0, 0x52494646); // "RIFF"
          wav.setUint32(4, 36 + dataSize, true);
          wav.setUint32(8, 0x57415645); // "WAVE"
          wav.setUint32(12, 0x666d7420); // "fmt "
          wav.setUint32(16, 16, true);
          wav.setUint16(20, 1, true); // PCM
          wav.setUint16(22, 1, true); // mono
          wav.setUint32(24, sampleRate, true);
          wav.setUint32(28, sampleRate * 2, true);
          wav.setUint16(32, 2, true);
          wav.setUint16(34, 16, true);
          wav.setUint32(36, 0x64617461); // "data"
          wav.setUint32(40, dataSize, true);

          const silentAudio = document.createElement("audio");
          silentAudio.setAttribute("playsinline", "");
          silentAudio.loop = true;
          silentAudio.src = URL.createObjectURL(
            new Blob([wav.buffer], { type: "audio/wav" }),
          );
          silentAudioRef.current = silentAudio;
        }
        void silentAudioRef.current.play().catch(() => undefined);
      }

      triggerStrike(note, mode);

      repeatTimerRef.current = window.setInterval(() => {
        const current = activeNoteRef.current;
        if (!current) {
          return;
        }
        triggerStrike(current, toneModeRef.current);
      }, REPEAT_INTERVAL_MS);
    },
    [triggerStrike],
  );

  const onToggleNote = useCallback(
    (note: TunerNote) => {
      if (activeNoteRef.current?.id === note.id) {
        stopPlayback();
        return;
      }
      startRepeatingNote(note, toneModeRef.current);
    },
    [startRepeatingNote, stopPlayback],
  );

  const onSelectToneMode = useCallback(
    (nextMode: ToneMode) => {
      toneModeRef.current = nextMode;
      setToneMode(nextMode);
      const current = activeNoteRef.current;
      if (current) {
        startRepeatingNote(current, nextMode);
      }
    },
    [startRepeatingNote],
  );

  const onSelectPiano = useCallback(() => {
    onSelectToneMode("piano");
  }, [onSelectToneMode]);

  const onSelectSine = useCallback(() => {
    onSelectToneMode("sine");
  }, [onSelectToneMode]);

  const handleBack = useCallback(() => {
    stopPlayback();
    onBack();
  }, [onBack, stopPlayback]);

  useSwipeBackOverride(swipeBackOverrideRef, handleBack, true);

  useEffect(() => {
    if (!isActive) {
      stopAudioOnly();
    }
  }, [isActive, stopAudioOnly]);

  useEffect(() => {
    return () => {
      stopAudioOnly();
      if (silentAudioRef.current) {
        URL.revokeObjectURL(silentAudioRef.current.src);
        silentAudioRef.current = null;
      }
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx && ctx.state !== "closed") {
        void ctx.close();
      }
    };
  }, [stopAudioOnly]);

  const octaveNotes = NOTES_BY_OCTAVE[selectedOctave] ?? NOTES_BY_OCTAVE[4];

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex items-center justify-between border-b border-border px-3 py-3">
        <BackButton onBack={handleBack} />
        <h1 className="text-lg font-semibold text-foreground">Tuner</h1>
        <div className="w-20" />
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4">
        <div className="space-y-5">
          {/* Active pitch status */}
          <div className="relative overflow-hidden rounded-xl border border-border bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                {activeNote ? (
                  <>
                    <div className="flex items-baseline gap-2.5">
                      <span className="text-3xl font-bold tracking-tight text-foreground">
                        {activeNote.id}
                      </span>
                      <span className="font-mono text-sm text-muted">
                        {activeNote.hz.toFixed(1)} Hz
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Playing every 5s · tap note again to stop
                    </p>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2 text-foreground">
                      <TunerIcon className="h-5 w-5 text-muted" />
                      <span className="text-base font-semibold">Tap a note to tune</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Repeats every 5s until toggled off
                    </p>
                  </>
                )}
              </div>

              {activeNote ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  className="inline-flex shrink-0 items-center gap-1.5"
                  onClick={stopPlayback}
                >
                  <StopIcon className="h-3.5 w-3.5 fill-current" />
                  Stop
                </Button>
              ) : null}
            </div>

            {activeNote ? (
              <div className="absolute inset-x-0 bottom-0 h-1 bg-border/60">
                <div
                  key={`${activeNote.id}-${pulseKey}`}
                  className="tuner-repeat-bar h-full w-full bg-accent"
                />
              </div>
            ) : null}
          </div>

          {/* Tone selector */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              Sound
            </span>
            <div className="inline-flex rounded-xl border border-border bg-surface p-1">
              <Button
                type="button"
                variant={toneMode === "piano" ? "primary" : "secondary"}
                size="sm"
                className="border-transparent"
                onClick={onSelectPiano}
              >
                Piano
              </Button>
              <Button
                type="button"
                variant={toneMode === "sine" ? "primary" : "secondary"}
                size="sm"
                className="border-transparent"
                onClick={onSelectSine}
              >
                Sine
              </Button>
            </div>
          </div>

          {/* Violin strings */}
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Violin
            </h2>
            <div className="grid grid-cols-4 gap-2">
              {VIOLIN_STRINGS.map((note) => (
                <NoteTileButton
                  key={note.id}
                  note={note}
                  isSelected={activeNote?.id === note.id}
                  onSelect={onToggleNote}
                />
              ))}
            </div>
          </section>

          {/* Guitar strings */}
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Guitar
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {GUITAR_STRINGS.map((note) => (
                <NoteTileButton
                  key={note.id}
                  note={note}
                  isSelected={activeNote?.id === note.id}
                  onSelect={onToggleNote}
                />
              ))}
            </div>
          </section>

          {/* Notes by octave */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
                All Notes
              </h2>
              <div className="inline-flex gap-1">
                {OCTAVES.map((octave) => (
                  <Button
                    key={octave}
                    type="button"
                    variant={selectedOctave === octave ? "soft" : "secondary"}
                    size="sm"
                    onClick={() => setSelectedOctave(octave)}
                  >
                    Oct {octave}
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {octaveNotes.map((note) => (
                <NoteTileButton
                  key={note.id}
                  note={note}
                  isSelected={activeNote?.id === note.id}
                  onSelect={onToggleNote}
                />
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
