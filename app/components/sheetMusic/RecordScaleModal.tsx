"use client";

import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent } from "react";
import AnimatedModal from "@/app/components/utils/AnimatedModal";
import { Button } from "@/app/ui-components";
import type { PitchNoteEvent, PitchTrackerHandle } from "./pitchDetector";
import type { SheetMusicAudioHandle } from "./sheetMusicAudio";
import {
  SCALE_KEY_OPTIONS,
  expectedScaleMidis,
  midiLabel,
} from "./sheetMusicScales";

type RecordScaleModalProps = {
  isPresented: boolean;
  isClosing: boolean;
  onClose: () => void;
  audio: SheetMusicAudioHandle;
  tracker: PitchTrackerHandle;
  ensureMic: () => Promise<boolean>;
};

type AnalysisFrame = {
  t: number;
  rms: number;
  midi: number | null;
  frequency: number | null;
  onset: boolean;
};

type Phase = "setup" | "recording" | "review" | "saving";

const FRAME_INTERVAL_MS = 40;

export default function RecordScaleModal({
  isPresented,
  isClosing,
  onClose,
  audio,
  tracker,
  ensureMic,
}: RecordScaleModalProps) {
  const [keyId, setKeyId] = useState("C");
  const [phase, setPhase] = useState<Phase>("setup");
  const [statusMessage, setStatusMessage] = useState("");
  const [liveLabel, setLiveLabel] = useState("");
  const [detectedEvents, setDetectedEvents] = useState<PitchNoteEvent[]>([]);
  const [savedId, setSavedId] = useState("");

  const recipe = expectedScaleMidis(keyId);
  const phaseRef = useRef<Phase>("setup");
  const detectedRef = useRef<PitchNoteEvent[]>([]);
  const framesRef = useRef<AnalysisFrame[]>([]);
  const recordStartedAtRef = useRef(0);
  const lastFrameAtRef = useRef(0);
  const lastOnsetSeenRef = useRef(0);
  const unsubRef = useRef<(() => void) | null>(null);
  const wavRef = useRef<{
    sampleRate: number;
    durationMs: number;
    wavBase64: string;
  } | null>(null);

  phaseRef.current = phase;
  const wasPresentedRef = useRef(false);

  const resetSession = useEffectEvent(() => {
    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }
    tracker.setEnabled(false);
    tracker.pullEvents();
    if (audio.isRunning()) {
      audio.stopWavCapture();
    }
    detectedRef.current = [];
    framesRef.current = [];
    wavRef.current = null;
    setDetectedEvents((prev) => (prev.length === 0 ? prev : []));
    setLiveLabel((prev) => (prev === "" ? prev : ""));
    setStatusMessage((prev) => (prev === "" ? prev : ""));
    setSavedId((prev) => (prev === "" ? prev : ""));
    setPhase((prev) => (prev === "setup" ? prev : "setup"));
  });

  // Only reset when the modal actually closes (not on every mount while closed).
  useEffect(() => {
    if (isPresented) {
      wasPresentedRef.current = true;
      return;
    }
    if (!wasPresentedRef.current) return;
    wasPresentedRef.current = false;
    resetSession();
  }, [isPresented]);

  const onKeyChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setKeyId(event.target.value);
  };

  const onFrame = useEffectEvent((now: number) => {
    if (phaseRef.current !== "recording") return;

    const events = tracker.pullEvents();
    if (events.length > 0) {
      detectedRef.current = [...detectedRef.current, ...events];
      setDetectedEvents(detectedRef.current);
      const lastOn = [...events].reverse().find((e) => e.kind === "on");
      if (lastOn) {
        setLiveLabel(`MIDI ${lastOn.midi} (${midiLabel(lastOn.midi)})`);
      }
    }

    if (now - lastFrameAtRef.current < FRAME_INTERVAL_MS) return;
    lastFrameAtRef.current = now;

    const debug = tracker.getDebug();
    const latestOnset = debug.onsetTimes[debug.onsetTimes.length - 1] ?? 0;
    const onset = latestOnset > lastOnsetSeenRef.current;
    if (onset) {
      lastOnsetSeenRef.current = latestOnset;
    }

    framesRef.current.push({
      t: now - recordStartedAtRef.current,
      rms: audio.getRms(),
      midi: debug.midi,
      frequency: debug.frequency,
      onset,
    });
  });

  const onStartRecord = async () => {
    setStatusMessage("");
    setSavedId("");
    const ok = await ensureMic();
    if (!ok) {
      setStatusMessage("Microphone permission is required.");
      return;
    }

    detectedRef.current = [];
    framesRef.current = [];
    wavRef.current = null;
    setDetectedEvents([]);
    setLiveLabel("Listening…");
    recordStartedAtRef.current = performance.now();
    lastFrameAtRef.current = 0;

    tracker.pullEvents();
    tracker.setEnabled(true);
    // Ignore any onset timestamps from before this take.
    const preexisting = tracker.getDebug().onsetTimes;
    lastOnsetSeenRef.current = preexisting[preexisting.length - 1] ?? 0;
    audio.startWavCapture();

    if (unsubRef.current) {
      unsubRef.current();
    }
    unsubRef.current = audio.onFrame(onFrame);
    setPhase("recording");
  };

  const onStopRecord = () => {
    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }
    const trailing = tracker.pullEvents();
    if (trailing.length > 0) {
      detectedRef.current = [...detectedRef.current, ...trailing];
      setDetectedEvents(detectedRef.current);
    }
    tracker.setEnabled(false);

    const wav = audio.stopWavCapture();
    if (!wav || !wav.wavBase64) {
      setStatusMessage("No audio captured — try again.");
      setPhase("setup");
      return;
    }
    wavRef.current = wav;
    setLiveLabel("");
    setPhase("review");
  };

  const onSave = async () => {
    const wav = wavRef.current;
    if (!wav) {
      setStatusMessage("Nothing to save.");
      return;
    }
    setPhase("saving");
    setStatusMessage("");
    try {
      const response = await fetch("/api/sheet-music-scale-recording-create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key_id: recipe.keyId,
          scale_type: recipe.scaleType,
          direction: recipe.direction,
          start_midi: recipe.startMidi,
          expected_midis: recipe.expectedMidis,
          detected_events: detectedRef.current,
          analysis_frames: framesRef.current,
          sample_rate: wav.sampleRate,
          duration_ms: wav.durationMs,
          wav_base64: wav.wavBase64,
        }),
      });
      const payload = (await response.json()) as {
        item?: { id: string };
        error?: { message?: string };
      };
      if (!response.ok || !payload.item) {
        setStatusMessage(payload.error?.message ?? "Save failed.");
        setPhase("review");
        return;
      }
      setSavedId(payload.item.id);
      setStatusMessage("Saved.");
      setPhase("review");
    } catch {
      setStatusMessage("Save failed.");
      setPhase("review");
    }
  };

  const onCloseModal = () => {
    if (phase === "recording" || phase === "saving") return;
    onClose();
  };

  const selectClass =
    "min-h-11 w-full rounded-lg border border-border bg-surface px-2 text-sm text-foreground disabled:opacity-60";

  const detectedOns = detectedEvents.filter((e) => e.kind === "on");

  return (
    <AnimatedModal
      isPresented={isPresented}
      isClosing={isClosing}
      onClose={onCloseModal}
      closeDisabled={phase === "recording" || phase === "saving"}
      ariaLabel="Record scale"
      title="Record scale"
      panelClassName="max-w-lg bg-bg shadow-xl"
      enableEdgeSwipeClose={phase === "setup" || (phase === "review" && !savedId)}
    >
      <div className="flex flex-col gap-4 px-4 pb-4 pt-1">
        <p className="text-xs text-muted">
          Major ascending, one octave. Play the notes in order — we store expected
          MIDI, detector events, analysis frames, and the raw WAV for later tuning.
        </p>

        <label className="flex flex-col gap-1 text-xs text-muted">
          Key
          <select
            className={selectClass}
            value={keyId}
            disabled={phase === "recording" || phase === "saving"}
            onChange={onKeyChange}
          >
            {SCALE_KEY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <p className="text-xs font-medium text-foreground">Expected</p>
          <p className="mt-1 text-sm text-foreground">
            {recipe.expectedMidis.map((m) => midiLabel(m)).join(" · ")}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            MIDI {recipe.expectedMidis.join(", ")} · start {recipe.startMidi}
          </p>
        </div>

        {phase === "recording" ? (
          <p className="text-sm text-foreground">{liveLabel || "Listening…"}</p>
        ) : null}

        {phase === "review" || phase === "saving" ? (
          <div className="rounded-lg border border-border bg-surface px-3 py-2">
            <p className="text-xs font-medium text-foreground">Detected (onsets)</p>
            <p className="mt-1 text-sm text-foreground">
              {detectedOns.length === 0
                ? "None"
                : detectedOns.map((e) => midiLabel(e.midi)).join(" · ")}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              {wavRef.current
                ? `${(wavRef.current.durationMs / 1000).toFixed(1)}s · ${wavRef.current.sampleRate} Hz · ${framesRef.current.length} frames`
                : ""}
            </p>
          </div>
        ) : null}

        {statusMessage ? (
          <p className={`text-sm ${savedId ? "text-muted" : "text-danger"}`}>
            {statusMessage}
            {savedId ? ` (${savedId.slice(0, 8)}…)` : ""}
          </p>
        ) : null}

        <div className="flex gap-2">
          {phase === "setup" ? (
            <Button
              type="button"
              variant="primary"
              className="min-h-11 flex-1"
              onClick={() => {
                void onStartRecord();
              }}
            >
              Record
            </Button>
          ) : null}
          {phase === "recording" ? (
            <Button
              type="button"
              variant="danger"
              className="min-h-11 flex-1"
              onClick={onStopRecord}
            >
              Stop
            </Button>
          ) : null}
          {phase === "review" ? (
            <>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 flex-1"
                onClick={() => {
                  resetSession();
                }}
              >
                Again
              </Button>
              <Button
                type="button"
                variant="primary"
                className="min-h-11 flex-1"
                disabled={Boolean(savedId)}
                onClick={() => {
                  void onSave();
                }}
              >
                {savedId ? "Saved" : "Save"}
              </Button>
            </>
          ) : null}
          {phase === "saving" ? (
            <Button type="button" variant="primary" className="min-h-11 flex-1" disabled>
              Saving…
            </Button>
          ) : null}
        </div>
      </div>
    </AnimatedModal>
  );
}
