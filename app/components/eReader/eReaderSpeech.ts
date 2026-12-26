"use client";

import type { KokoroTTS } from "kokoro-js";
import { reportClientError } from "@/app/lib/errorReport";

/** Hugging Face ONNX export used by kokoro-js in the browser. */
const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

/** Default American-English voice (matches patisserie). */
const KOKORO_VOICE_ID = "af_heart" as const;

const OS_SPEECH_BASE_RATE = 0.95;
const MAX_CHUNK_CHARS = 260;
const KOKORO_CRASH_BREADCRUMB_KEY = "ereader_kokoro_loading_ts";
const KOKORO_CRASH_WINDOW_MS = 15 * 60 * 1000;

export type ReaderVoiceEngine = "kokoro" | "system";

type KokoroDevice = "webgpu" | "wasm";
type KokoroDtype = "fp32" | "q8";

type KokoroModule = {
  KokoroTTS: typeof KokoroTTS;
  env: {
    wasmPaths: string | { wasm?: string | URL; mjs?: string | URL };
  };
};

type KokoroProgressInfo = {
  status: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
};

type GpuNavigator = Navigator & {
  gpu?: {
    requestAdapter: () => Promise<object | null>;
  };
};

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export type ReaderSpeechStatus = {
  phase: "idle" | "loading" | "ready" | "failed";
  detail: string;
  lastSpokenEngine: ReaderVoiceEngine | null;
};

export type SpeakPageArgs = {
  speed: number;
  preferredEngine: ReaderVoiceEngine;
  onProgress?: (chunkIndex: number, totalChunks: number) => void;
  onEngine?: (engine: ReaderVoiceEngine) => void;
  onEnd: () => void;
  onError: (message: string) => void;
};

type GeneratedPcm = {
  samples: Float32Array;
  sampleRate: number;
};

type SpeechQueueItem = {
  text: string;
  pcmPromise: Promise<GeneratedPcm | null> | null;
};

const PREFERRED_VOICE_NAME =
  /Samantha|Ava|Karen|Moira|Google US English|Enhanced|Premium|Neural|Natural/i;

const COMMON_ABBREV_RE =
  /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Capt|Col|Gen|Lt|Rev|vs|etc|Fig|No|Vol)\.$/;

let speakGeneration = 0;
let activeSpeed = 1;
let isPaused = false;
let sharedAudioCtx: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;
let usingOsEngine = false;

let kokoroModule: KokoroModule | null = null;
let kokoroTts: KokoroTTS | null = null;
let kokoroDevice: KokoroDevice | null = null;
let kokoroWarmPromise: Promise<boolean> | null = null;

let speechStatus: ReaderSpeechStatus = {
  phase: "idle",
  detail: "Ready",
  lastSpokenEngine: null,
};
const statusListeners = new Set<(status: ReaderSpeechStatus) => void>();

function setSpeechStatus(next: ReaderSpeechStatus): void {
  speechStatus = next;
  statusListeners.forEach((listener) => {
    listener(next);
  });
}

export function subscribeReaderSpeechStatus(
  listener: (status: ReaderSpeechStatus) => void,
): () => void {
  statusListeners.add(listener);
  listener(speechStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

function isIosOrSafari(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const ua = navigator.userAgent;
  const isIos =
    /iP(hone|od|ad)/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIos) {
    return true;
  }
  const isSafari =
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
  return isSafari;
}

function hasRecentKokoroCrashBreadcrumb(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const raw = window.localStorage.getItem(KOKORO_CRASH_BREADCRUMB_KEY);
    if (!raw) {
      return false;
    }
    const ts = Number(raw);
    if (!Number.isFinite(ts) || Date.now() - ts > KOKORO_CRASH_WINDOW_MS) {
      window.localStorage.removeItem(KOKORO_CRASH_BREADCRUMB_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function clearKokoroCrashBreadcrumb(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(KOKORO_CRASH_BREADCRUMB_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function resetKokoroFailure(): void {
  clearKokoroCrashBreadcrumb();
  if (speechStatus.phase === "failed") {
    kokoroWarmPromise = null;
    setSpeechStatus({
      phase: "idle",
      detail: "Ready",
      lastSpokenEngine: speechStatus.lastSpokenEngine,
    });
  }
}

function isBrowserSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined"
  );
}

function isKokoroReady(): boolean {
  return speechStatus.phase === "ready" && kokoroTts !== null;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (sharedAudioCtx && sharedAudioCtx.state !== "closed") {
    return sharedAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  sharedAudioCtx = new AudioCtx();
  return sharedAudioCtx;
}

/**
 * Call synchronously inside a user tap/click handler so iOS Safari unlocks
 * Web Audio (and SpeechSynthesis when starting playback) before async work.
 */
export function unlockReaderAudio(unlockSpeechSynthesis = false): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === "suspended") {
    void ctx.resume().catch(() => {
      // Ignore unlock rejection; play path handles fallback.
    });
  }
  if (
    unlockSpeechSynthesis &&
    isIosOrSafari() &&
    isBrowserSpeechSynthesisSupported() &&
    !window.speechSynthesis.speaking
  ) {
    try {
      const prime = new SpeechSynthesisUtterance("");
      prime.volume = 0;
      window.speechSynthesis.speak(prime);
    } catch {
      // Ignore SpeechSynthesis unlock failures.
    }
  }
}

function clearAudioPlayback(): void {
  if (currentSource) {
    currentSource.onended = null;
    try {
      currentSource.stop();
    } catch {
      // Already stopped.
    }
    try {
      currentSource.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
    currentSource = null;
  }
}

export function stopReaderSpeech(): void {
  speakGeneration += 1;
  isPaused = false;
  usingOsEngine = false;
  clearAudioPlayback();
  if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  if (isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}

export function pauseReaderSpeech(): void {
  isPaused = true;
  if (currentSource && sharedAudioCtx && sharedAudioCtx.state === "running") {
    void sharedAudioCtx.suspend().catch(() => {});
  }
  if (usingOsEngine && isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.pause();
  }
}

export function resumeReaderSpeech(): void {
  isPaused = false;
  if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  if (usingOsEngine && isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.resume();
  }
}

export function setReaderSpeechSpeed(speed: number): void {
  activeSpeed = speed;
  if (currentSource) {
    currentSource.playbackRate.value = speed;
  }
}

function splitLongClause(text: string): string[] {
  const result: string[] = [];
  let remaining = text.trim();

  while (remaining.length > MAX_CHUNK_CHARS) {
    const windowSlice = remaining.slice(0, MAX_CHUNK_CHARS);
    let cut = -1;
    for (const delimiter of ["; ", ": ", "— ", " - ", ", "]) {
      const idx = windowSlice.lastIndexOf(delimiter);
      if (idx >= Math.floor(MAX_CHUNK_CHARS * 0.45)) {
        cut = idx + delimiter.length;
        break;
      }
    }
    if (cut < 0) {
      const spaceIdx = windowSlice.lastIndexOf(" ");
      cut = spaceIdx > 0 ? spaceIdx : MAX_CHUNK_CHARS;
    }
    const piece = remaining.slice(0, cut).trim();
    if (piece) {
      result.push(piece);
    }
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) {
    result.push(remaining);
  }
  return result;
}

/** Split page text into natural sentence chunks sized cleanly for Kokoro. */
export function splitTextIntoSpeakChunks(text: string): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return [];
  }

  const sentences: string[] = [];
  let start = 0;

  for (let index = 0; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (char !== "." && char !== "!" && char !== "?") {
      continue;
    }

    let endIndex = index;
    while (
      endIndex + 1 < cleaned.length &&
      /["”'’)\]]/.test(cleaned[endIndex + 1])
    ) {
      endIndex += 1;
    }

    const nextChar = cleaned[endIndex + 1];
    if (nextChar && !/\s/.test(nextChar)) {
      continue;
    }

    const candidate = cleaned.slice(start, endIndex + 1).trim();
    if (char === "." && COMMON_ABBREV_RE.test(candidate)) {
      continue;
    }

    if (candidate) {
      sentences.push(candidate);
    }
    start = endIndex + 1;
    index = endIndex;
  }

  const tail = cleaned.slice(start).trim();
  if (tail) {
    sentences.push(tail);
  }

  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= MAX_CHUNK_CHARS) {
      chunks.push(sentence);
    } else {
      chunks.push(...splitLongClause(sentence));
    }
  }
  return chunks;
}

function pickOsVoice(): SpeechSynthesisVoice | null {
  if (!isBrowserSpeechSynthesisSupported()) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) {
    return null;
  }
  const preferred = voices.find(
    (voice) =>
      voice.lang.toLowerCase().startsWith("en") &&
      PREFERRED_VOICE_NAME.test(voice.name),
  );
  if (preferred) {
    return preferred;
  }
  const english = voices.find((voice) =>
    voice.lang.toLowerCase().startsWith("en"),
  );
  return english ?? voices[0] ?? null;
}

function speakWithOs(
  text: string,
  callbacks: {
    onEngine?: (engine: ReaderVoiceEngine) => void;
    onEnd: () => void;
    onError: (message: string) => void;
  },
  generation: number,
  reasonDetail?: string,
): void {
  if (!isBrowserSpeechSynthesisSupported()) {
    callbacks.onError("Speech synthesis isn't supported in this browser.");
    return;
  }

  usingOsEngine = true;
  callbacks.onEngine?.("system");
  setSpeechStatus({
    ...speechStatus,
    lastSpokenEngine: "system",
    detail: reasonDetail ?? "System voice",
  });

  let settled = false;
  let started = false;
  const safetyMs = Math.min(60_000, Math.max(4_000, text.length * 95));

  function settleEnd(): void {
    if (settled || generation !== speakGeneration) {
      return;
    }
    settled = true;
    usingOsEngine = false;
    window.clearInterval(watchId);
    window.clearTimeout(safetyId);
    callbacks.onEnd();
  }

  function settleError(message: string): void {
    if (settled || generation !== speakGeneration) {
      return;
    }
    settled = true;
    usingOsEngine = false;
    window.clearInterval(watchId);
    window.clearTimeout(safetyId);
    callbacks.onError(message);
  }

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  utterance.rate = Math.min(2, Math.max(0.5, OS_SPEECH_BASE_RATE * activeSpeed));
  const voice = pickOsVoice();
  if (voice) {
    utterance.voice = voice;
  }

  utterance.onstart = () => {
    started = true;
  };
  utterance.onend = () => {
    settleEnd();
  };
  utterance.onerror = () => {
    settleError("Couldn't read this passage aloud.");
  };

  let watchTicks = 0;
  const watchId = window.setInterval(() => {
    if (generation !== speakGeneration) {
      window.clearInterval(watchId);
      return;
    }
    if (isPaused) {
      return;
    }
    watchTicks += 1;
    // Classic iOS Safari stall workaround: nudge ~every 5s while speaking.
    if (window.speechSynthesis.speaking) {
      if (watchTicks % 20 === 0) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      }
      return;
    }
    if (started && !window.speechSynthesis.pending) {
      settleEnd();
    }
  }, 250);

  const safetyId = window.setTimeout(() => {
    if (!isPaused) {
      settleEnd();
    }
  }, safetyMs);

  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

async function playPcmAudio(
  pcm: GeneratedPcm,
  callbacks: {
    onEngine?: (engine: ReaderVoiceEngine) => void;
    onEnd: () => void;
    onError: (message: string) => void;
  },
  generation: number,
): Promise<void> {
  clearAudioPlayback();
  usingOsEngine = false;

  const ctx = getAudioContext();
  if (!ctx) {
    callbacks.onError("Web Audio isn't supported in this browser.");
    return;
  }

  if (!isPaused && ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      if (generation !== speakGeneration) {
        return;
      }
      callbacks.onError("Tap Play again to enable audio.");
      return;
    }
  }

  if (generation !== speakGeneration) {
    return;
  }

  const audioBuffer = ctx.createBuffer(1, pcm.samples.length, pcm.sampleRate);
  audioBuffer.getChannelData(0).set(pcm.samples);

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.playbackRate.value = activeSpeed;
  source.connect(ctx.destination);
  currentSource = source;

  const deviceLabel = kokoroDevice === "webgpu" ? "WebGPU" : "WASM";
  callbacks.onEngine?.("kokoro");
  setSpeechStatus({
    phase: "ready",
    detail: `Kokoro (${deviceLabel})`,
    lastSpokenEngine: "kokoro",
  });

  source.onended = () => {
    if (generation !== speakGeneration) {
      return;
    }
    if (currentSource === source) {
      currentSource = null;
    }
    try {
      source.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
    callbacks.onEnd();
  };

  if (isPaused && ctx.state === "running") {
    void ctx.suspend().catch(() => {});
  }
  source.start(0);
}

async function loadKokoroModule(): Promise<KokoroModule> {
  if (kokoroModule) {
    return kokoroModule;
  }
  const loaded = await import("kokoro-js");
  const moduleApi: KokoroModule = {
    KokoroTTS: loaded.KokoroTTS,
    env: loaded.env,
  };
  kokoroModule = moduleApi;
  return moduleApi;
}

function localOrtWasmPaths(): { wasm: string; mjs: string } {
  const origin = window.location.origin;
  return {
    wasm: `${origin}/onnx/ort-wasm-simd-threaded.jsep.wasm`,
    mjs: `${origin}/onnx/ort-wasm-simd-threaded.jsep.mjs`,
  };
}

/**
 * Only use WebGPU on desktop non-Safari browsers.
 * iOS/Safari WebGPU allocates ~326 MB fp32 weights + Metal shaders which hits
 * WebKit's per-tab Jetsam memory cap and crashes the page on iPhone.
 */
async function detectSafeWebGpu(): Promise<boolean> {
  if (typeof navigator === "undefined" || isIosOrSafari()) {
    return false;
  }
  const nav = navigator as GpuNavigator;
  if (!nav.gpu) {
    return false;
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

function formatProgressDetail(info: KokoroProgressInfo): string | null {
  if (info.status !== "progress") {
    return null;
  }
  if (typeof info.progress === "number" && Number.isFinite(info.progress)) {
    const percent = Math.min(99, Math.max(0, Math.round(info.progress)));
    return `Downloading voice… ${percent}%`;
  }
  if (
    typeof info.loaded === "number" &&
    typeof info.total === "number" &&
    info.total > 0
  ) {
    const percent = Math.min(
      99,
      Math.max(0, Math.round((info.loaded * 100) / info.total)),
    );
    return `Downloading voice… ${percent}%`;
  }
  return null;
}

async function createKokoroSession(
  moduleApi: KokoroModule,
  device: KokoroDevice,
  dtype: KokoroDtype,
): Promise<KokoroTTS> {
  moduleApi.env.wasmPaths = localOrtWasmPaths();

  const transformers = await import("@huggingface/transformers");
  if (transformers.env.backends?.onnx) {
    transformers.env.backends.onnx.logLevel = "error";
    if (transformers.env.backends.onnx.wasm) {
      transformers.env.backends.onnx.wasm.numThreads = 1;
      transformers.env.backends.onnx.wasm.wasmPaths = localOrtWasmPaths();
    }
  }

  setSpeechStatus({
    phase: "loading",
    detail:
      device === "webgpu"
        ? "Loading voice (WebGPU)…"
        : "Loading voice (WASM)…",
    lastSpokenEngine: speechStatus.lastSpokenEngine,
  });

  try {
    window.localStorage.setItem(KOKORO_CRASH_BREADCRUMB_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors.
  }

  try {
    return await moduleApi.KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype,
      device,
      progress_callback: (info) => {
        const detail = formatProgressDetail(info);
        if (!detail) {
          return;
        }
        setSpeechStatus({
          phase: "loading",
          detail,
          lastSpokenEngine: speechStatus.lastSpokenEngine,
        });
      },
    });
  } finally {
    clearKokoroCrashBreadcrumb();
  }
}

/** Download + warm Kokoro in-browser (safe desktop WebGPU, else WASM q8). */
export function warmReaderSpeech(): Promise<boolean> {
  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }
  if (kokoroTts && speechStatus.phase === "ready") {
    return Promise.resolve(true);
  }
  if (hasRecentKokoroCrashBreadcrumb()) {
    setSpeechStatus({
      phase: "failed",
      detail: "Low memory — using System voice",
      lastSpokenEngine: "system",
    });
    return Promise.resolve(false);
  }
  if (kokoroWarmPromise) {
    return kokoroWarmPromise;
  }

  setSpeechStatus({
    phase: "loading",
    detail: "Preparing neural voice…",
    lastSpokenEngine: speechStatus.lastSpokenEngine,
  });

  kokoroWarmPromise = loadKokoroModule()
    .then(async (moduleApi) => {
      const preferWebGpu = await detectSafeWebGpu();

      if (preferWebGpu) {
        try {
          kokoroTts = await createKokoroSession(moduleApi, "webgpu", "fp32");
          kokoroDevice = "webgpu";
        } catch (webGpuError) {
          console.warn("[kokoro] WebGPU load failed — falling back to WASM", webGpuError);
          kokoroTts = await createKokoroSession(moduleApi, "wasm", "q8");
          kokoroDevice = "wasm";
        }
      } else {
        kokoroTts = await createKokoroSession(moduleApi, "wasm", "q8");
        kokoroDevice = "wasm";
      }

      const deviceLabel = kokoroDevice === "webgpu" ? "WebGPU" : "WASM";
      setSpeechStatus({
        phase: "ready",
        detail: `Kokoro (${deviceLabel})`,
        lastSpokenEngine: speechStatus.lastSpokenEngine,
      });
      return true;
    })
    .catch((error: unknown) => {
      const asError = error instanceof Error ? error : new Error(String(error));
      console.error("[kokoro] warm failed", asError);
      kokoroTts = null;
      kokoroDevice = null;
      kokoroWarmPromise = null;
      setSpeechStatus({
        phase: "failed",
        detail: "Using System voice",
        lastSpokenEngine: speechStatus.lastSpokenEngine,
      });
      reportClientError("ereader_kokoro_warm", asError, {
        modelId: KOKORO_MODEL_ID,
        voiceId: KOKORO_VOICE_ID,
      });
      return false;
    });

  return kokoroWarmPromise;
}

async function generateKokoroPcm(
  text: string,
  generation: number,
): Promise<GeneratedPcm | null> {
  try {
    if (!kokoroTts) {
      const warmed = await warmReaderSpeech();
      if (!warmed || !kokoroTts) {
        return null;
      }
    }
    if (generation !== speakGeneration) {
      return null;
    }

    const rawAudio = await kokoroTts.generate(text, {
      voice: KOKORO_VOICE_ID,
    });
    if (generation !== speakGeneration) {
      return null;
    }

    const samples = rawAudio.audio;
    if (!samples || samples.length === 0) {
      throw new Error("Kokoro returned empty audio");
    }
    return {
      samples,
      sampleRate: rawAudio.sampling_rate || 24_000,
    };
  } catch (error) {
    const asError = error instanceof Error ? error : new Error(String(error));
    console.error("[kokoro] speak failed", asError);
    reportClientError("ereader_kokoro_speak", asError, {
      device: kokoroDevice ?? "unknown",
      textLen: text.length,
    });
    return null;
  }
}

function prefetchKokoroItem(item: SpeechQueueItem, generation: number): void {
  if (item.pcmPromise !== null || !isKokoroReady()) {
    return;
  }
  item.pcmPromise = generateKokoroPcm(item.text, generation);
}

/**
 * Speak one page's text sentence-by-sentence, using Kokoro (with safe WASM q8
 * on Safari/iOS and WebGPU fp32 on desktop Chromium) or browser SpeechSynthesis.
 */
export function speakPageText(text: string, args: SpeakPageArgs): void {
  stopReaderSpeech();
  activeSpeed = args.speed;
  const generation = speakGeneration;

  const chunks = splitTextIntoSpeakChunks(text);
  if (chunks.length === 0) {
    args.onEnd();
    return;
  }

  const queue: SpeechQueueItem[] = chunks.map((chunk) => ({
    text: chunk,
    pcmPromise: null,
  }));
  const totalChunks = queue.length;
  const useKokoro = args.preferredEngine === "kokoro";
  let currentIndex = 0;

  async function speakNext(): Promise<void> {
    if (generation !== speakGeneration) {
      return;
    }
    const item = queue[currentIndex];
    if (!item) {
      args.onEnd();
      return;
    }

    args.onProgress?.(currentIndex + 1, totalChunks);

    const onChunkDone = () => {
      if (generation !== speakGeneration) {
        return;
      }
      currentIndex += 1;
      void speakNext();
    };

    if (useKokoro) {
      if (!isKokoroReady() && speechStatus.phase !== "failed") {
        await warmReaderSpeech();
      }
      if (generation !== speakGeneration) {
        return;
      }

      prefetchKokoroItem(item, generation);

      if (item.pcmPromise) {
        const pcm = await item.pcmPromise;
        item.pcmPromise = null;
        if (generation !== speakGeneration) {
          return;
        }
        if (pcm) {
          const nextItem = queue[currentIndex + 1];
          // Prefetch next sentence only on non-iOS devices to keep iPhone RAM minimal.
          if (nextItem && !isIosOrSafari()) {
            prefetchKokoroItem(nextItem, generation);
          }
          await playPcmAudio(
            pcm,
            {
              onEngine: args.onEngine,
              onEnd: onChunkDone,
              onError: args.onError,
            },
            generation,
          );
          return;
        }
      }
    }

    speakWithOs(
      item.text,
      {
        onEngine: args.onEngine,
        onEnd: onChunkDone,
        onError: args.onError,
      },
      generation,
      useKokoro && speechStatus.phase === "failed"
        ? speechStatus.detail
        : undefined,
    );
  }

  void speakNext();
}
