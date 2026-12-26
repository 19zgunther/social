"use client";

import type { KokoroTTS } from "kokoro-js";
import { reportClientError } from "@/app/lib/errorReport";

/** Hugging Face ONNX export used by kokoro-js in the browser. */
const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

/** Default American-English voice (matches patisserie). */
const KOKORO_VOICE_ID = "af_heart" as const;

const OS_SPEECH_BASE_RATE = 0.95;
const MAX_CHUNK_CHARS = 260;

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

export type ReaderSpeechStatus = {
  phase: "idle" | "loading" | "ready" | "failed";
  detail: string;
  lastSpokenEngine: "kokoro" | "system" | null;
};

export type SpeakPageArgs = {
  speed: number;
  onProgress?: (chunkIndex: number, totalChunks: number) => void;
  onEngine?: (engine: "kokoro" | "system") => void;
  onEnd: () => void;
  onError: (message: string) => void;
};

type SpeechQueueItem = {
  text: string;
  blobPromise: Promise<Blob | null> | null;
};

const PREFERRED_VOICE_NAME =
  /Samantha|Ava|Karen|Moira|Google US English|Enhanced|Premium|Neural|Natural/i;

const COMMON_ABBREV_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Capt|Col|Gen|Lt|Rev|vs|etc|Fig|No|Vol)\.$/;

let speakGeneration = 0;
let activeSpeed = 1;
let isPaused = false;
let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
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

function isBrowserSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined"
  );
}

function isKokoroReady(): boolean {
  return speechStatus.phase === "ready" && kokoroTts !== null;
}

function clearAudioPlayback(): void {
  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
}

export function stopReaderSpeech(): void {
  speakGeneration += 1;
  isPaused = false;
  usingOsEngine = false;
  clearAudioPlayback();
  if (isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}

export function pauseReaderSpeech(): void {
  isPaused = true;
  if (currentAudio && !currentAudio.paused) {
    currentAudio.pause();
  }
  if (usingOsEngine && isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.pause();
  }
}

export function resumeReaderSpeech(): void {
  isPaused = false;
  if (currentAudio && currentAudio.paused) {
    void currentAudio.play().catch(() => {
      // Ignore play rejection if audio was already cleared.
    });
  }
  if (usingOsEngine && isBrowserSpeechSynthesisSupported()) {
    window.speechSynthesis.resume();
  }
}

export function setReaderSpeechSpeed(speed: number): void {
  activeSpeed = speed;
  if (currentAudio) {
    currentAudio.playbackRate = speed;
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
    onEngine?: (engine: "kokoro" | "system") => void;
    onEnd: () => void;
    onError: (message: string) => void;
  },
  generation: number,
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
    detail:
      speechStatus.phase === "ready"
        ? "Using system voice"
        : speechStatus.detail,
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

function playWavBlob(
  blob: Blob,
  callbacks: {
    onEngine?: (engine: "kokoro" | "system") => void;
    onEnd: () => void;
    onError: (message: string) => void;
  },
  generation: number,
): void {
  clearAudioPlayback();
  usingOsEngine = false;

  const objectUrl = URL.createObjectURL(blob);
  currentObjectUrl = objectUrl;
  const audio = new Audio(objectUrl);
  audio.playbackRate = activeSpeed;
  currentAudio = audio;

  const deviceLabel = kokoroDevice === "webgpu" ? "WebGPU" : "WASM";
  callbacks.onEngine?.("kokoro");
  setSpeechStatus({
    phase: "ready",
    detail: `Kokoro (${deviceLabel})`,
    lastSpokenEngine: "kokoro",
  });

  audio.onended = () => {
    if (generation !== speakGeneration) {
      return;
    }
    clearAudioPlayback();
    callbacks.onEnd();
  };
  audio.onerror = () => {
    if (generation !== speakGeneration) {
      return;
    }
    clearAudioPlayback();
    callbacks.onError("Couldn't play generated audio.");
  };

  if (isPaused) {
    return;
  }

  const playResult = audio.play();
  if (playResult && typeof playResult.then === "function") {
    playResult.catch(() => {
      if (generation !== speakGeneration) {
        return;
      }
      clearAudioPlayback();
      callbacks.onError("Couldn't play generated audio.");
    });
  }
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

async function detectWebGpu(): Promise<boolean> {
  if (typeof navigator === "undefined") {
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
  if (transformers.env.backends?.onnx?.wasm) {
    transformers.env.backends.onnx.wasm.numThreads = 1;
    transformers.env.backends.onnx.wasm.wasmPaths = localOrtWasmPaths();
  }

  setSpeechStatus({
    phase: "loading",
    detail:
      device === "webgpu"
        ? "Loading voice (WebGPU)…"
        : "Loading voice (WASM)…",
    lastSpokenEngine: speechStatus.lastSpokenEngine,
  });

  return moduleApi.KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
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
}

/** Download + warm Kokoro in-browser (WebGPU when available, else WASM). */
export function warmReaderSpeech(): Promise<boolean> {
  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }
  if (kokoroTts && speechStatus.phase === "ready") {
    return Promise.resolve(true);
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
      const preferWebGpu = await detectWebGpu();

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
        detail: "Using system voice",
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

async function generateKokoroBlob(
  text: string,
  generation: number,
): Promise<Blob | null> {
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

    const blob = rawAudio.toBlob();
    if (!blob || blob.size < 44) {
      throw new Error("Kokoro returned empty audio");
    }
    return blob;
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
  if (item.blobPromise !== null || !isKokoroReady()) {
    return;
  }
  item.blobPromise = generateKokoroBlob(item.text, generation);
}

/**
 * Speak one page's text sentence-by-sentence with next-sentence Kokoro prefetch,
 * falling back cleanly to browser SpeechSynthesis if Kokoro is unavailable.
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
    blobPromise: null,
  }));
  const totalChunks = queue.length;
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

    if (!isKokoroReady() && speechStatus.phase !== "failed") {
      await warmReaderSpeech();
    }
    if (generation !== speakGeneration) {
      return;
    }

    prefetchKokoroItem(item, generation);

    const nextItem = queue[currentIndex + 1];
    const onChunkDone = () => {
      if (generation !== speakGeneration) {
        return;
      }
      currentIndex += 1;
      void speakNext();
    };

    if (item.blobPromise) {
      const blob = await item.blobPromise;
      if (generation !== speakGeneration) {
        return;
      }
      if (blob) {
        if (nextItem) {
          prefetchKokoroItem(nextItem, generation);
        }
        playWavBlob(
          blob,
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

    speakWithOs(
      item.text,
      {
        onEngine: args.onEngine,
        onEnd: onChunkDone,
        onError: args.onError,
      },
      generation,
    );
  }

  void speakNext();
}
