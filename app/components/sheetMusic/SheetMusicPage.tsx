"use client";

import { useEffect, useEffectEvent, useRef, useState, type MutableRefObject } from "react";
import BackButton from "@/app/components/utils/BackButton";
import { useSwipeBackOverride } from "@/app/components/utils/useTabNavigation";
import { PlayIcon, VolumeOffIcon, VolumeOnIcon } from "@/app/components/Icons";
import { Button } from "@/app/ui-components";
import SheetMusicCanvas from "./SheetMusicCanvas";
import SheetMusicControls from "./sheetMusicControls";
import VisualMetronome from "./VisualMetronome";
import SpectrogramView from "./SpectrogramView";
import { createPitchDetector, type PitchDetectorHandle } from "./pitchDetector";
import { playScoreEvents, type ScorePlaybackHandle } from "./scorePlayback";
import {
  getKeyInfo,
  largestDurationFitting,
  makeNoteEvent,
  makeRestEvent,
  measureBeats,
  pulseMs,
  quarterNoteMs,
  snapDurationBeats,
  spellMidi,
  splitDurationAcrossBar,
  type ScoreEvent,
  type ScoreSettings,
} from "./sheetMusicModel";

type SheetMusicPageProps = {
  onBack: () => void;
  swipeBackOverrideRef: MutableRefObject<(() => void) | null>;
};

type SessionPhase = "idle" | "metro" | "count_in" | "recording";

const DEFAULT_SETTINGS: ScoreSettings = {
  clef: "treble",
  keyId: "C",
  timeSignature: { numerator: 4, denominator: 4 },
  bpm: 100,
};

const FLASH_MS = 140;
/** Detector already does envelope note-off; keep a short page-side grace. */
const NOTE_RELEASE_MS = 120;
/** Only insert a rest after a clearer gap (avoids chopping phrases). */
const SILENCE_BEFORE_REST_MS = 300;
/** Neighbor pitch while held (not octave — octaves handled separately). */
function isNeighborPitch(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1;
}

function playMetronomeClick(
  audioCtx: AudioContext,
  isDownbeat: boolean,
): void {
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = "square";
  osc.frequency.value = isDownbeat ? 1400 : 900;
  gain.gain.setValueAtTime(isDownbeat ? 0.18 : 0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(now);
  osc.stop(now + 0.07);
}

/** Visual pulses in one measure (4 in 4/4, 6 in 6/8, …). */
function pulsesPerMeasure(settings: ScoreSettings): number {
  return Math.max(1, settings.timeSignature.numerator);
}

export default function SheetMusicPage({
  onBack,
  swipeBackOverrideRef,
}: SheetMusicPageProps) {
  const [settings, setSettings] = useState<ScoreSettings>(DEFAULT_SETTINGS);
  const [events, setEvents] = useState<ScoreEvent[]>([]);
  const [sessionPhase, setSessionPhase] = useState<SessionPhase>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [metroStartMs, setMetroStartMs] = useState(0);
  const [metroFlash, setMetroFlash] = useState(false);
  const [beatIndex, setBeatIndex] = useState(0);
  const [liveMidiLabel, setLiveMidiLabel] = useState("");
  const [audibleMetronome, setAudibleMetronome] = useState(false);
  const [playingBack, setPlayingBack] = useState(false);

  const detectorRef = useRef<PitchDetectorHandle | null>(null);
  const clickCtxRef = useRef<AudioContext | null>(null);
  const playbackRef = useRef<ScorePlaybackHandle | null>(null);
  const settingsRef = useRef(settings);
  const eventsRef = useRef(events);
  const sessionPhaseRef = useRef<SessionPhase>("idle");
  const audibleRef = useRef(false);
  const measurePosRef = useRef(0);
  const activeNoteRef = useRef<{ midi: number; startedAt: number } | null>(null);
  const silenceStartedRef = useRef<number | null>(null);
  const pendingReleaseRef = useRef<number | null>(null);
  const pendingPitchRef = useRef<{ midi: number; since: number } | null>(null);
  const clockRafRef = useRef(0);
  const metroStartRef = useRef(0);
  const lastPulseRef = useRef(-1);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writingEnabledRef = useRef(false);

  settingsRef.current = settings;
  eventsRef.current = events;
  sessionPhaseRef.current = sessionPhase;
  audibleRef.current = audibleMetronome;

  useSwipeBackOverride(swipeBackOverrideRef, onBack, true);

  const appendEvents = useEffectEvent((next: ScoreEvent[]) => {
    if (next.length === 0) return;
    setEvents((prev) => {
      const merged = [...prev, ...next];
      eventsRef.current = merged;
      return merged;
    });
  });

  const finalizeActiveNote = useEffectEvent((endedAt: number) => {
    if (!writingEnabledRef.current) {
      activeNoteRef.current = null;
      return;
    }
    const active = activeNoteRef.current;
    if (!active) return;
    activeNoteRef.current = null;

    const currentSettings = settingsRef.current;
    const key = getKeyInfo(currentSettings.keyId);
    const msPerQuarter = quarterNoteMs(currentSettings);
    const rawBeats = (endedAt - active.startedAt) / msPerQuarter;
    const snapped = snapDurationBeats(rawBeats);
    if (!snapped) return;

    const measureLen = measureBeats(currentSettings.timeSignature);
    const parts = splitDurationAcrossBar(snapped, measurePosRef.current, measureLen);
    const noteEvents: ScoreEvent[] = parts.map((duration) =>
      makeNoteEvent(active.midi, duration, currentSettings.clef, key),
    );
    for (const part of parts) {
      measurePosRef.current = (measurePosRef.current + part) % measureLen;
    }
    appendEvents(noteEvents);
  });

  const appendSilenceRests = useEffectEvent((silenceMs: number) => {
    if (!writingEnabledRef.current) return;
    const currentSettings = settingsRef.current;
    const msPerQuarter = quarterNoteMs(currentSettings);
    let rawBeats = silenceMs / msPerQuarter;
    const measureLen = measureBeats(currentSettings.timeSignature);
    const rests: ScoreEvent[] = [];

    while (rawBeats >= 0.2) {
      const remainingInBar = measureLen - measurePosRef.current;
      const fit = largestDurationFitting(Math.min(rawBeats, remainingInBar));
      if (!fit) break;
      rests.push(makeRestEvent(fit));
      measurePosRef.current = (measurePosRef.current + fit) % measureLen;
      rawBeats -= fit;
    }
    appendEvents(rests);
  });

  const processPitch = useEffectEvent((now: number) => {
    const detector = detectorRef.current;
    if (!detector || !writingEnabledRef.current) return;

    const midi = detector.getStableMidi();
    const sample = detector.getRawSample();

    if (midi !== null) {
      setLiveMidiLabel(`MIDI ${midi}`);
      pendingReleaseRef.current = null;
      silenceStartedRef.current = null;

      const active = activeNoteRef.current;
      if (!active) {
        // Confirm new pitch before starting (pluck attack is noisy)
        const pending = pendingPitchRef.current;
        if (!pending || pending.midi !== midi) {
          pendingPitchRef.current = { midi, since: now };
          return;
        }
        if (now - pending.since < 20) {
          return;
        }
        if (
          silenceStartedRef.current !== null &&
          pending.since - silenceStartedRef.current >= SILENCE_BEFORE_REST_MS
        ) {
          appendSilenceRests(pending.since - silenceStartedRef.current);
        }
        silenceStartedRef.current = null;
        pendingPitchRef.current = null;
        activeNoteRef.current = { midi, startedAt: pending.since };
        return;
      }

      // Hold through small pitch flicker while the string rings
      if (isNeighborPitch(active.midi, midi)) {
        pendingPitchRef.current = null;
        return;
      }
      // Octave-down reading while held — ignore
      if (midi === active.midi - 12) {
        pendingPitchRef.current = null;
        return;
      }
      // Octave-up vs locked note — we started too low; rewrite pitch in place
      if (midi === active.midi + 12) {
        activeNoteRef.current = { midi, startedAt: active.startedAt };
        pendingPitchRef.current = null;
        return;
      }

      // Real pitch change: require a longer confirm so overtones don't split notes
      const pending = pendingPitchRef.current;
      if (!pending || pending.midi !== midi) {
        pendingPitchRef.current = { midi, since: now };
        return;
      }
      if (now - pending.since < 60) {
        return;
      }
      if (isNeighborPitch(active.midi, pending.midi) || pending.midi === active.midi - 12) {
        pendingPitchRef.current = null;
        return;
      }
      pendingPitchRef.current = null;
      finalizeActiveNote(now);
      activeNoteRef.current = { midi, startedAt: now };
      return;
    }

    setLiveMidiLabel(sample ? "…" : "Listening");
    pendingPitchRef.current = null;

    if (activeNoteRef.current) {
      if (pendingReleaseRef.current === null) {
        pendingReleaseRef.current = now;
        return;
      }
      if (now - pendingReleaseRef.current < NOTE_RELEASE_MS) {
        return;
      }
      // End at first silence — duration includes the ring up to release start
      finalizeActiveNote(pendingReleaseRef.current);
      pendingReleaseRef.current = null;
    }

    if (silenceStartedRef.current === null) {
      silenceStartedRef.current = now;
    }
  });

  const pulseClick = useEffectEvent((indexInMeasure: number) => {
    setBeatIndex(indexInMeasure);
    setMetroFlash(true);
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = setTimeout(() => {
      setMetroFlash(false);
    }, FLASH_MS);

    if (!audibleRef.current) return;
    const ctx = clickCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    playMetronomeClick(ctx, indexInMeasure === 0);
  });

  const tickClock = useEffectEvent(() => {
    const phase = sessionPhaseRef.current;
    if (phase !== "metro" && phase !== "count_in" && phase !== "recording") {
      return;
    }

    const currentSettings = settingsRef.current;
    const ms = pulseMs(currentSettings);
    const pulsesInMeasure = pulsesPerMeasure(currentSettings);
    const countInPulses = pulsesInMeasure;
    const elapsed = performance.now() - metroStartRef.current;
    const totalPulsesExact = elapsed / ms;
    const absolutePulse = Math.floor(totalPulsesExact);
    const indexInMeasure =
      ((absolutePulse % pulsesInMeasure) + pulsesInMeasure) % pulsesInMeasure;

    if (absolutePulse !== lastPulseRef.current) {
      lastPulseRef.current = absolutePulse;
      pulseClick(indexInMeasure);
    }

    // After one full measure of count-in, start writing
    if (phase === "count_in" && absolutePulse >= countInPulses) {
      writingEnabledRef.current = true;
      // Don't start a silence timer yet — avoid a leading rest before the first note
      silenceStartedRef.current = null;
      activeNoteRef.current = null;
      pendingReleaseRef.current = null;
      pendingPitchRef.current = null;
      sessionPhaseRef.current = "recording";
      setSessionPhase("recording");
      setLiveMidiLabel("Listening");
    }

    if (sessionPhaseRef.current === "recording") {
      processPitch(performance.now());
    }

    clockRafRef.current = requestAnimationFrame(tickClock);
  });

  const startMetroClock = useEffectEvent((phase: "metro" | "count_in") => {
    const startMs = performance.now();
    metroStartRef.current = startMs;
    setMetroStartMs(startMs);
    writingEnabledRef.current = false;
    activeNoteRef.current = null;
    silenceStartedRef.current = null;
    pendingReleaseRef.current = null;
    pendingPitchRef.current = null;

    sessionPhaseRef.current = phase;
    setSessionPhase(phase);
    setBeatIndex(0);
    // Fire beat 0 immediately; mark as already handled so the first RAF tick doesn't double-click
    lastPulseRef.current = 0;
    pulseClick(0);

    if (clockRafRef.current) {
      cancelAnimationFrame(clockRafRef.current);
    }
    clockRafRef.current = requestAnimationFrame(tickClock);
  });

  const stopMetroClock = useEffectEvent(() => {
    if (clockRafRef.current) {
      cancelAnimationFrame(clockRafRef.current);
      clockRafRef.current = 0;
    }
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    lastPulseRef.current = -1;
    setMetroFlash(false);
    setBeatIndex(0);
  });

  const stopPlayback = useEffectEvent(() => {
    if (!playbackRef.current) return;
    const handle = playbackRef.current;
    playbackRef.current = null;
    handle.stop();
    setPlayingBack(false);
  });

  const onPlaybackEnded = useEffectEvent(() => {
    playbackRef.current = null;
    setPlayingBack(false);
  });

  const stopSession = useEffectEvent(() => {
    stopPlayback();
    stopMetroClock();
    sessionPhaseRef.current = "idle";
    writingEnabledRef.current = false;
    setSessionPhase("idle");

    finalizeActiveNote(performance.now());
    detectorRef.current?.stop();
    detectorRef.current = null;
    activeNoteRef.current = null;
    silenceStartedRef.current = null;
    pendingReleaseRef.current = null;
    pendingPitchRef.current = null;
    setLiveMidiLabel("");
  });

  const ensureClickContext = async () => {
    if (!clickCtxRef.current) {
      clickCtxRef.current = new AudioContext();
    }
    if (clickCtxRef.current.state === "suspended") {
      await clickCtxRef.current.resume();
    }
    return clickCtxRef.current;
  };

  const onToggleAudible = async () => {
    const next = !audibleMetronome;
    setAudibleMetronome(next);
    audibleRef.current = next;
    if (next) {
      const ctx = await ensureClickContext();
      playMetronomeClick(ctx, true);
    }
  };

  const onToggleMetro = async () => {
    if (sessionPhaseRef.current === "metro") {
      stopSession();
      return;
    }
    if (sessionPhaseRef.current !== "idle") return;
    stopPlayback();
    if (audibleRef.current) {
      await ensureClickContext();
    }
    startMetroClock("metro");
  };

  const onRecord = async () => {
    setErrorMessage("");
    try {
      stopPlayback();
      const detector = createPitchDetector();
      detectorRef.current = detector;
      await detector.start();
      if (audibleRef.current) {
        await ensureClickContext();
      }

      setLiveMidiLabel("Count-in…");
      startMetroClock("count_in");
    } catch {
      setErrorMessage("Microphone permission is required to record.");
      detectorRef.current?.stop();
      detectorRef.current = null;
      stopMetroClock();
      sessionPhaseRef.current = "idle";
      setSessionPhase("idle");
    }
  };

  const onStop = () => {
    stopSession();
  };

  const onClear = () => {
    if (sessionPhaseRef.current !== "idle") {
      stopSession();
    }
    stopPlayback();
    setEvents([]);
    eventsRef.current = [];
    measurePosRef.current = 0;
    setErrorMessage("");
  };

  const onTogglePlayback = () => {
    if (playbackRef.current) {
      stopPlayback();
      return;
    }
    if (events.length === 0) return;
    if (sessionPhaseRef.current === "count_in" || sessionPhaseRef.current === "recording") {
      return;
    }
    if (sessionPhaseRef.current === "metro") {
      stopMetroClock();
      sessionPhaseRef.current = "idle";
      setSessionPhase("idle");
    }
    setPlayingBack(true);
    playbackRef.current = playScoreEvents(events, settings, () => {
      onPlaybackEnded();
    });
  };

  const onSettingsChange = (next: ScoreSettings) => {
    const clefOrKeyChanged =
      next.clef !== settings.clef || next.keyId !== settings.keyId;
    const tempoOrTimeChanged =
      next.bpm !== settings.bpm ||
      next.timeSignature.numerator !== settings.timeSignature.numerator ||
      next.timeSignature.denominator !== settings.timeSignature.denominator;
    setSettings(next);

    // Keep preview metronome in sync when tempo/time changes
    if (sessionPhaseRef.current === "metro" && tempoOrTimeChanged) {
      const startMs = performance.now();
      metroStartRef.current = startMs;
      setMetroStartMs(startMs);
      lastPulseRef.current = 0;
      pulseClick(0);
    }

    if (!clefOrKeyChanged) return;
    const key = getKeyInfo(next.keyId);
    setEvents((prev) => {
      const rewritten = prev.map((event) => {
        if (event.kind !== "note") return event;
        const spelled = spellMidi(event.midi, next.clef, key);
        return {
          ...event,
          staffStep: spelled.staffStep,
          accidental: spelled.accidental,
        };
      });
      eventsRef.current = rewritten;
      return rewritten;
    });
  };

  useEffect(() => {
    return () => {
      stopSession();
      if (clickCtxRef.current) {
        void clickCtxRef.current.close();
        clickCtxRef.current = null;
      }
    };
    // Unmount-only cleanup; stopSession is a stable effect event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recording = sessionPhase === "count_in" || sessionPhase === "recording";
  const metroRunning =
    sessionPhase === "metro" || sessionPhase === "count_in" || sessionPhase === "recording";
  const beatsVisual = pulsesPerMeasure(settings);
  const statusHint =
    sessionPhase === "metro"
      ? "Metronome preview — adjust tempo, then hit Record when ready."
      : sessionPhase === "count_in"
        ? `Count-in: beat ${beatIndex + 1} of ${beatsVisual}`
        : sessionPhase === "recording"
          ? "Recording — play one note at a time."
          : "Play one note at a time. Hold length sets note value from the tempo.";

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex items-center justify-between border-b border-border px-3 py-3">
        <BackButton onBack={onBack} />
        <h1 className="text-lg font-semibold text-foreground">Sheet Music</h1>
        <div className="w-20" />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4">
        <SheetMusicControls
          settings={settings}
          disabled={recording || playingBack}
          onChange={onSettingsChange}
        />

        <div className="flex flex-col items-center gap-2">
          <div className="flex w-full items-stretch gap-2 overflow-x-auto">
            <Button
              type="button"
              variant={sessionPhase === "metro" ? "soft" : "secondary"}
              size="sm"
              className="min-h-11 shrink-0 self-center px-3"
              disabled={recording || playingBack}
              onClick={() => {
                void onToggleMetro();
              }}
            >
              {sessionPhase === "metro" ? "Stop" : "Metro"}
            </Button>
            <div className="shrink-0">
              <VisualMetronome
                metroStartMs={metroStartMs}
                pulseDurationMs={pulseMs(settings)}
                flash={metroFlash}
                beatIndex={beatIndex % beatsVisual}
                beatsPerMeasure={beatsVisual}
                bpm={settings.bpm}
                running={metroRunning}
                countingIn={sessionPhase === "count_in"}
              />
            </div>
            <SpectrogramView height={220} />
            <Button
              type="button"
              variant={audibleMetronome ? "soft" : "secondary"}
              size="sm"
              className="min-h-11 shrink-0 self-center inline-flex items-center gap-1.5 px-3"
              onClick={() => {
                void onToggleAudible();
              }}
            >
              {audibleMetronome ? (
                <VolumeOnIcon className="h-4 w-4" />
              ) : (
                <VolumeOffIcon className="h-4 w-4" />
              )}
              {audibleMetronome ? "Audible" : "Silent"}
            </Button>
          </div>
          {liveMidiLabel ? (
            <p className="text-xs text-muted">{liveMidiLabel}</p>
          ) : null}
        </div>

        <div className="flex gap-2">
          {recording ? (
            <Button type="button" variant="danger" className="min-h-11 flex-1" onClick={onStop}>
              Stop
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              className="min-h-11 flex-1"
              disabled={playingBack}
              onClick={onRecord}
            >
              Record
            </Button>
          )}
          <Button
            type="button"
            variant={playingBack ? "soft" : "secondary"}
            className="min-h-11 flex-1 inline-flex items-center justify-center gap-2"
            disabled={recording || (!playingBack && events.length === 0)}
            onClick={onTogglePlayback}
          >
            <PlayIcon className="h-4 w-4" />
            {playingBack ? "Stop" : "Play"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 flex-1"
            onClick={onClear}
          >
            Clear
          </Button>
        </div>

        {errorMessage ? (
          <p className="text-sm text-danger">{errorMessage}</p>
        ) : (
          <p className="text-xs text-muted">{statusHint}</p>
        )}

        <SheetMusicCanvas events={events} settings={settings} />
      </div>
    </div>
  );
}
