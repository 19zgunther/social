"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  BrightnessIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  FitPageIcon,
  FitWidthIcon,
  NightModeIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
  VolumeOnIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/app/components/Icons";
import BackButton from "@/app/components/utils/BackButton";
import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";
import { Button, IconButton, TextField } from "@/app/ui-components";
import type { EReaderBookItem } from "@/app/types/interfaces";
import {
  extractPdfPageText,
  isRenderCancelledError,
  loadPdfDocument,
  startRenderPdfPage,
  type PdfFitMode,
} from "./eReaderPdf";
import {
  pauseReaderSpeech,
  resetKokoroFailure,
  resumeReaderSpeech,
  setReaderSpeechSpeed,
  speakPageText,
  stopReaderSpeech,
  subscribeReaderSpeechStatus,
  unlockReaderAudio,
  type ReaderSpeechStatus,
  type ReaderVoiceEngine,
} from "./eReaderSpeech";

const NIGHT_MODE_STORAGE_KEY = "ereader_night_mode";
const FIT_MODE_STORAGE_KEY = "ereader_fit_mode";
const TTS_SPEED_STORAGE_KEY = "ereader_tts_speed";
const TTS_ENGINE_STORAGE_KEY = "ereader_tts_engine";
const TTS_SPEED_OPTIONS = [0.85, 1, 1.15, 1.3, 1.5] as const;
const PAGE_SAVE_DEBOUNCE_MS = 350;
const RESIZE_DEBOUNCE_MS = 80;
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.4;
const ZOOM_STEP = 0.2;

const subscribeNoop = () => () => {};
const clientMountedSnapshot = () => true;
const serverMountedSnapshot = () => false;

type EReaderViewerProps = {
  book: EReaderBookItem;
  pdfUrl: string;
  onBookUpdated: (book: EReaderBookItem) => void;
  onClose: () => void;
};

function readStoredNightMode(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return window.localStorage.getItem(NIGHT_MODE_STORAGE_KEY) === "1";
}

function readStoredFitMode(): PdfFitMode {
  if (typeof window === "undefined") {
    return "fit-width";
  }
  return window.localStorage.getItem(FIT_MODE_STORAGE_KEY) === "fit-page"
    ? "fit-page"
    : "fit-width";
}

function readStoredTtsSpeed(): number {
  if (typeof window === "undefined") {
    return 1;
  }
  const raw = Number(window.localStorage.getItem(TTS_SPEED_STORAGE_KEY));
  return TTS_SPEED_OPTIONS.includes(raw as (typeof TTS_SPEED_OPTIONS)[number])
    ? raw
    : 1;
}

function readStoredTtsEngine(): ReaderVoiceEngine {
  if (typeof window === "undefined") {
    return "kokoro";
  }
  return window.localStorage.getItem(TTS_ENGINE_STORAGE_KEY) === "system"
    ? "system"
    : "kokoro";
}

export default function EReaderViewer({
  book,
  pdfUrl,
  onBookUpdated,
  onClose,
}: EReaderViewerProps) {
  const mounted = useSyncExternalStore(
    subscribeNoop,
    clientMountedSnapshot,
    serverMountedSnapshot,
  );
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState(true);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [currentPage, setCurrentPage] = useState(Math.max(1, book.current_page));
  const [totalPages, setTotalPages] = useState<number | null>(book.total_pages);
  const [fitMode, setFitMode] = useState<PdfFitMode>(readStoredFitMode);
  const [zoom, setZoom] = useState(1);
  const [nightMode, setNightMode] = useState(readStoredNightMode);
  const [isJumpOpen, setIsJumpOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState("");
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [ttsState, setTtsState] = useState<"idle" | "loading" | "playing" | "paused">("idle");
  const [ttsProgress, setTtsProgress] = useState<{ index: number; total: number } | null>(null);
  const [ttsError, setTtsError] = useState("");
  const [ttsSpeed, setTtsSpeed] = useState(readStoredTtsSpeed);
  const [ttsEngine, setTtsEngine] = useState<ReaderVoiceEngine>(readStoredTtsEngine);
  const [speechStatus, setSpeechStatus] = useState<ReaderSpeechStatus>({
    phase: "idle",
    detail: "Ready",
    lastSpokenEngine: null,
  });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRenderTaskRef = useRef<RenderTask | null>(null);
  const renderVersionRef = useRef(0);
  const ttsSessionRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const latestPageRef = useRef(Math.max(1, book.current_page));
  const lastSavedPageRef = useRef(Math.max(1, book.current_page));
  const bookRef = useRef(book);
  bookRef.current = book;
  const onBookUpdatedRef = useRef(onBookUpdated);
  onBookUpdatedRef.current = onBookUpdated;

  const persistPageToServer = useCallback(
    (pageToSave: number, options?: { keepalive?: boolean; totalPagesOverride?: number }) => {
      const targetBook = bookRef.current;
      const bodyPayload: {
        action: "update";
        book_id: string;
        current_page: number;
        total_pages?: number;
      } = {
        action: "update",
        book_id: targetBook.id,
        current_page: pageToSave,
      };
      if (options?.totalPagesOverride !== undefined) {
        bodyPayload.total_pages = options.totalPagesOverride;
      }
      lastSavedPageRef.current = pageToSave;

      void fetch("/api/e-reader-books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
        keepalive: options?.keepalive === true,
      })
        .then(async (response) => {
          if (!response.ok) {
            return;
          }
          const payload = (await response.json()) as { book?: EReaderBookItem };
          if (payload.book) {
            onBookUpdatedRef.current(payload.book);
          }
        })
        .catch(() => {
          // Best-effort persistence; next page change retries.
        });
    },
    [],
  );

  const flushPendingPageSave = useCallback(
    (keepalive = false) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (latestPageRef.current !== lastSavedPageRef.current) {
        persistPageToServer(latestPageRef.current, { keepalive });
      }
    },
    [persistPageToServer],
  );

  const stopTts = useCallback(() => {
    ttsSessionRef.current += 1;
    stopReaderSpeech();
    setTtsState("idle");
    setTtsProgress(null);
    setTtsError("");
  }, []);

  const goToPage = useCallback(
    (requestedPage: number) => {
      const maxPage = totalPages ?? Number.MAX_SAFE_INTEGER;
      const clamped = Math.min(maxPage, Math.max(1, Math.trunc(requestedPage)));
      if (clamped === latestPageRef.current) {
        return;
      }
      stopTts();
      latestPageRef.current = clamped;
      setCurrentPage(clamped);

      const viewport = viewportRef.current;
      if (viewport) {
        viewport.scrollTop = 0;
        viewport.scrollLeft = 0;
      }

      onBookUpdatedRef.current({
        ...bookRef.current,
        current_page: clamped,
        total_pages: totalPages ?? bookRef.current.total_pages,
      });

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        persistPageToServer(latestPageRef.current);
      }, PAGE_SAVE_DEBOUNCE_MS);
    },
    [persistPageToServer, stopTts, totalPages],
  );

  useEffect(() => {
    return subscribeReaderSpeechStatus(setSpeechStatus);
  }, []);

  useEffect(() => {
    return () => {
      stopReaderSpeech();
    };
  }, []);

  // Load PDF document once per open/retry.
  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();
    let loadedDoc: PDFDocumentProxy | null = null;

    setIsLoadingDoc(true);
    setLoadError("");

    const run = async () => {
      try {
        const doc = await loadPdfDocument({
          pdfId: book.pdf_id,
          pdfUrl,
          signal: abortController.signal,
        });
        if (cancelled) {
          await doc.loadingTask.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);

        const clampedPage = Math.min(doc.numPages, Math.max(1, latestPageRef.current));
        if (clampedPage !== latestPageRef.current) {
          latestPageRef.current = clampedPage;
          setCurrentPage(clampedPage);
        }

        if (bookRef.current.total_pages !== doc.numPages || clampedPage !== bookRef.current.current_page) {
          onBookUpdatedRef.current({
            ...bookRef.current,
            current_page: clampedPage,
            total_pages: doc.numPages,
          });
          persistPageToServer(clampedPage, { totalPagesOverride: doc.numPages });
        }
      } catch (error) {
        if (cancelled || abortController.signal.aborted) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Could not open this PDF.";
        setLoadError(message);
      } finally {
        if (!cancelled) {
          setIsLoadingDoc(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      abortController.abort();
      if (loadedDoc) {
        void loadedDoc.loadingTask.destroy();
      }
      setPdfDoc(null);
    };
  }, [book.pdf_id, pdfUrl, loadAttempt, persistPageToServer]);

  // Track viewport size cleanly across portrait <-> landscape transitions.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }

    let resizeTimer: number | null = null;
    const syncSize = () => {
      const rect = element.getBoundingClientRect();
      const nextWidth = Math.floor(rect.width);
      const nextHeight = Math.floor(rect.height);
      if (nextWidth <= 0 || nextHeight <= 0) {
        return;
      }
      setContainerSize((previous) =>
        previous.width === nextWidth && previous.height === nextHeight
          ? previous
          : { width: nextWidth, height: nextHeight },
      );
    };

    syncSize();
    const observer = new ResizeObserver(() => {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        syncSize();
      }, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
    };
  }, [mounted]);

  // Render ONLY the current page to the canvas whenever page, size, fitMode, or zoom changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (
      isLoadingDoc ||
      !pdfDoc ||
      !canvas ||
      containerSize.width <= 0 ||
      containerSize.height <= 0
    ) {
      return;
    }

    const version = renderVersionRef.current + 1;
    renderVersionRef.current = version;
    setIsRenderingPage(true);

    const run = async () => {
      const previousTask = activeRenderTaskRef.current;
      if (previousTask) {
        activeRenderTaskRef.current = null;
        previousTask.cancel();
        try {
          await previousTask.promise;
        } catch {
          // Expected when cancelling an in-flight render.
        }
      }

      if (renderVersionRef.current !== version) {
        return;
      }

      try {
        const task = await startRenderPdfPage({
          pdfDoc,
          pageNumber: currentPage,
          canvas,
          containerWidth: containerSize.width,
          containerHeight: containerSize.height,
          fitMode,
          zoom,
        });
        if (renderVersionRef.current !== version) {
          task.cancel();
          return;
        }
        activeRenderTaskRef.current = task;
        await task.promise;
        if (activeRenderTaskRef.current === task) {
          activeRenderTaskRef.current = null;
        }
      } catch (error) {
        if (!isRenderCancelledError(error) && renderVersionRef.current === version) {
          const message =
            error instanceof Error ? error.message : "Failed to render page.";
          setLoadError(message);
        }
      } finally {
        if (renderVersionRef.current === version) {
          setIsRenderingPage(false);
        }
      }
    };

    void run();

    return () => {
      const task = activeRenderTaskRef.current;
      if (task) {
        task.cancel();
      }
    };
  }, [isLoadingDoc, pdfDoc, currentPage, containerSize.width, containerSize.height, fitMode, zoom]);

  // Persist current page when backgrounding or leaving the browser/PWA.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushPendingPageSave(true);
      }
    };
    const handlePageHide = () => {
      flushPendingPageSave(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      flushPendingPageSave(true);
    };
  }, [flushPendingPageSave]);

  const handleClose = useCallback(() => {
    stopTts();
    flushPendingPageSave(false);
    onClose();
  }, [flushPendingPageSave, onClose, stopTts]);

  const handleStartReadPage = useCallback(
    async (engineOverride?: ReaderVoiceEngine) => {
      if (!pdfDoc) {
        return;
      }
      unlockReaderAudio(true);
      const targetEngine = engineOverride ?? ttsEngine;
      const session = ttsSessionRef.current + 1;
      ttsSessionRef.current = session;
      setTtsError("");
      setTtsProgress(null);
      setTtsState("loading");

      try {
        const pageText = await extractPdfPageText(pdfDoc, currentPage);
        if (ttsSessionRef.current !== session) {
          return;
        }
        if (!pageText) {
          setTtsState("idle");
          setTtsError("No readable text found on this page.");
          return;
        }

        setTtsState("playing");
        speakPageText(pageText, {
          speed: ttsSpeed,
          preferredEngine: targetEngine,
          onProgress: (index, total) => {
            if (ttsSessionRef.current !== session) {
              return;
            }
            setTtsProgress({ index, total });
          },
          onEnd: () => {
            if (ttsSessionRef.current !== session) {
              return;
            }
            setTtsState("idle");
            setTtsProgress(null);
          },
          onError: (message) => {
            if (ttsSessionRef.current !== session) {
              return;
            }
            setTtsState("idle");
            setTtsProgress(null);
            setTtsError(message);
          },
        });
      } catch {
        if (ttsSessionRef.current !== session) {
          return;
        }
        setTtsState("idle");
        setTtsError("Could not extract text from this page.");
      }
    },
    [currentPage, pdfDoc, ttsEngine, ttsSpeed],
  );

  const handleToggleTts = useCallback(() => {
    if (ttsState === "idle") {
      void handleStartReadPage();
      return;
    }
    if (ttsState === "loading") {
      stopTts();
      return;
    }
    if (ttsState === "playing") {
      pauseReaderSpeech();
      setTtsState("paused");
      return;
    }
    unlockReaderAudio();
    resumeReaderSpeech();
    setTtsState("playing");
  }, [handleStartReadPage, stopTts, ttsState]);

  const effectiveTtsEngine: ReaderVoiceEngine =
    ttsEngine === "kokoro" && speechStatus.phase === "failed"
      ? "system"
      : ttsEngine;

  const handleToggleTtsEngine = useCallback(() => {
    const next: ReaderVoiceEngine =
      effectiveTtsEngine === "kokoro" ? "system" : "kokoro";
    window.localStorage.setItem(TTS_ENGINE_STORAGE_KEY, next);
    if (next === "kokoro") {
      resetKokoroFailure();
    }
    setTtsEngine(next);
    if (ttsState !== "idle") {
      void handleStartReadPage(next);
    }
  }, [effectiveTtsEngine, handleStartReadPage, ttsState]);

  const handleCycleTtsSpeed = useCallback(() => {
    setTtsSpeed((previous) => {
      const idx = TTS_SPEED_OPTIONS.indexOf(
        previous as (typeof TTS_SPEED_OPTIONS)[number],
      );
      const next = TTS_SPEED_OPTIONS[(idx + 1) % TTS_SPEED_OPTIONS.length];
      window.localStorage.setItem(TTS_SPEED_STORAGE_KEY, String(next));
      setReaderSpeechSpeed(next);
      return next;
    });
  }, []);

  const handleDismissTtsError = useCallback(() => {
    setTtsError("");
  }, []);

  const handlePrevPage = useCallback(() => {
    if (currentPage <= 1) {
      return;
    }
    goToPage(currentPage - 1);
  }, [currentPage, goToPage]);

  const handleNextPage = useCallback(() => {
    if (totalPages !== null && currentPage >= totalPages) {
      return;
    }
    goToPage(currentPage + 1);
  }, [currentPage, totalPages, goToPage]);

  const handleToggleFitMode = useCallback(() => {
    setFitMode((previous) => {
      const next: PdfFitMode = previous === "fit-width" ? "fit-page" : "fit-width";
      window.localStorage.setItem(FIT_MODE_STORAGE_KEY, next);
      return next;
    });
    setZoom(1);
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((previous) =>
      Math.max(MIN_ZOOM, Math.round((previous - ZOOM_STEP) * 10) / 10),
    );
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((previous) =>
      Math.min(MAX_ZOOM, Math.round((previous + ZOOM_STEP) * 10) / 10),
    );
  }, []);

  const handleToggleNightMode = useCallback(() => {
    setNightMode((previous) => {
      const next = !previous;
      window.localStorage.setItem(NIGHT_MODE_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }, []);

  const handleOpenJump = useCallback(() => {
    setJumpInput(String(currentPage));
    setIsJumpOpen(true);
  }, [currentPage]);

  const handleCloseJump = useCallback(() => {
    setIsJumpOpen(false);
  }, []);

  const handleSubmitJump = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const parsed = Number.parseInt(jumpInput.trim(), 10);
      if (Number.isFinite(parsed) && parsed >= 1) {
        goToPage(parsed);
      }
      setIsJumpOpen(false);
    },
    [jumpInput, goToPage],
  );

  const handleRetryLoad = useCallback(() => {
    setLoadAttempt((previous) => previous + 1);
  }, []);

  // Desktop keyboard navigation.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

      if (event.key === "Escape") {
        event.preventDefault();
        if (isJumpOpen) {
          setIsJumpOpen(false);
        } else {
          handleClose();
        }
        return;
      }

      if (isInputFocused) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        handlePrevPage();
      } else if (event.key === "ArrowRight" || event.key === "PageDown") {
        event.preventDefault();
        handleNextPage();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [handleClose, handleNextPage, handlePrevPage, isJumpOpen]);

  if (!mounted) {
    return null;
  }

  const canGoPrev = currentPage > 1;
  const canGoNext = totalPages === null ? true : currentPage < totalPages;
  const centerVertically = fitMode === "fit-page" && zoom <= 1;

  return createPortal(
    <div
      className={`${DONT_SWIPE_TABS_CLASSNAME} fixed inset-0 z-[2000] flex flex-col bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]`}
      role="region"
      aria-label={`E-Reader: ${book.title}`}
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center gap-1.5 border-b border-border bg-bg/95 px-2 py-2">
        <BackButton onBack={handleClose} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          {book.title}
        </h1>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            variant="ghost"
            onClick={handleToggleTts}
            disabled={isLoadingDoc || !pdfDoc}
            className={ttsState !== "idle" ? "text-accent" : undefined}
            aria-label={
              ttsState === "playing" || ttsState === "loading"
                ? "Pause read aloud"
                : ttsState === "paused"
                  ? "Resume read aloud"
                  : "Read page aloud"
            }
            title={
              ttsState === "playing"
                ? "Pause reading"
                : ttsState === "paused"
                  ? "Resume reading"
                  : "Read page aloud"
            }
          >
            {ttsState === "playing" || ttsState === "loading" ? (
              <PauseIcon className="h-4 w-4" />
            ) : ttsState === "paused" ? (
              <PlayIcon className="h-4 w-4" />
            ) : (
              <VolumeOnIcon className="h-4 w-4" />
            )}
          </IconButton>
          <IconButton
            variant="ghost"
            onClick={handleZoomOut}
            disabled={zoom <= MIN_ZOOM || isLoadingDoc}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOutIcon className="h-4 w-4" />
          </IconButton>
          <IconButton
            variant="ghost"
            onClick={handleZoomIn}
            disabled={zoom >= MAX_ZOOM || isLoadingDoc}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomInIcon className="h-4 w-4" />
          </IconButton>
          <IconButton
            variant="ghost"
            onClick={handleToggleFitMode}
            disabled={isLoadingDoc}
            aria-label={fitMode === "fit-width" ? "Switch to fit page" : "Switch to fit width"}
            title={fitMode === "fit-width" ? "Fit page" : "Fit width"}
          >
            {fitMode === "fit-width" ? (
              <FitPageIcon className="h-4 w-4" />
            ) : (
              <FitWidthIcon className="h-4 w-4" />
            )}
          </IconButton>
          <IconButton
            variant="ghost"
            onClick={handleToggleNightMode}
            aria-label={nightMode ? "Switch to light page" : "Switch to dark page"}
            title={nightMode ? "Light paper" : "Dark paper"}
          >
            {nightMode ? (
              <BrightnessIcon className="h-4 w-4" />
            ) : (
              <NightModeIcon className="h-4 w-4" />
            )}
          </IconButton>
        </div>
      </header>

      {/* Single-Page PDF Viewport */}
      <div
        ref={viewportRef}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain touch-pan-x touch-pan-y bg-bg"
      >
        {isLoadingDoc ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm font-medium text-foreground">Opening book…</p>
            <p className="text-xs text-muted">Loading page {currentPage}</p>
          </div>
        ) : loadError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-danger">{loadError}</p>
            <Button variant="soft" size="sm" onClick={handleRetryLoad}>
              Try again
            </Button>
          </div>
        ) : (
          <div
            className={`flex min-h-full min-w-full justify-center p-2 ${
              centerVertically ? "items-center" : "items-start"
            }`}
          >
            <canvas
              ref={canvasRef}
              className="block rounded-sm bg-white shadow-lg"
              style={
                nightMode
                  ? { filter: "invert(0.9) hue-rotate(180deg)" }
                  : undefined
              }
            />
          </div>
        )}

        {!isLoadingDoc && !loadError && isRenderingPage ? (
          <div className="pointer-events-none fixed right-3 top-14 rounded-full border border-border bg-surface/90 px-2.5 py-1 text-xs text-muted shadow">
            Rendering…
          </div>
        ) : null}
      </div>

      {/* Compact Page-by-Page TTS Strip */}
      {ttsState !== "idle" || ttsError ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface px-3 py-1.5">
          {ttsError ? (
            <>
              <p className="min-w-0 flex-1 truncate text-xs text-danger">{ttsError}</p>
              <IconButton
                variant="ghost"
                onClick={handleDismissTtsError}
                aria-label="Dismiss speech message"
              >
                <CloseIcon className="h-4 w-4" />
              </IconButton>
            </>
          ) : (
            <>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <IconButton
                  variant="ghost"
                  onClick={handleToggleTts}
                  aria-label={ttsState === "paused" ? "Resume reading" : "Pause reading"}
                >
                  {ttsState === "paused" ? (
                    <PlayIcon className="h-4 w-4 text-accent" />
                  ) : (
                    <PauseIcon className="h-4 w-4 text-accent" />
                  )}
                </IconButton>
                <IconButton
                  variant="ghost"
                  onClick={stopTts}
                  aria-label="Stop reading"
                  title="Stop"
                >
                  <StopIcon className="h-3.5 w-3.5" />
                </IconButton>
                <span className="min-w-0 truncate text-xs text-muted">
                  {ttsEngine === "kokoro" &&
                  (ttsState === "loading" || speechStatus.phase === "loading")
                    ? speechStatus.detail
                    : ttsState === "paused"
                      ? `Paused${ttsProgress ? ` · ${ttsProgress.index}/${ttsProgress.total}` : ""}`
                      : `Reading${ttsProgress ? ` · ${ttsProgress.index}/${ttsProgress.total}` : ""}${
                          ttsEngine === "kokoro" && speechStatus.phase === "failed"
                            ? ` · ${speechStatus.detail}`
                            : ""
                        }`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleTtsEngine}
                  className="shrink-0 rounded-lg border border-border bg-bg px-2 py-1 text-xs font-medium text-foreground transition hover:bg-border/40"
                  title="Switch between Kokoro neural voice and System voice"
                >
                  {effectiveTtsEngine === "kokoro" ? "Kokoro" : "System"}
                </button>
                <button
                  type="button"
                  onClick={handleCycleTtsSpeed}
                  className="shrink-0 rounded-lg border border-border bg-bg px-2 py-1 text-xs font-medium text-foreground transition hover:bg-border/40"
                  title="Change reading speed"
                >
                  {ttsSpeed}x
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* Optional Jump-to-Page Bar */}
      {isJumpOpen ? (
        <form
          onSubmit={handleSubmitJump}
          className="flex shrink-0 items-center justify-center gap-2 border-t border-border bg-surface px-3 py-2"
        >
          <span className="text-xs text-muted">Go to page</span>
          <TextField
            type="number"
            inputMode="numeric"
            min={1}
            max={totalPages ?? undefined}
            value={jumpInput}
            onChange={(event) => setJumpInput(event.target.value)}
            className="w-24 py-1.5 text-center"
            aria-label="Page number"
            autoFocus
          />
          {totalPages !== null ? (
            <span className="text-xs text-muted">of {totalPages}</span>
          ) : null}
          <Button type="submit" variant="primary" size="sm">
            Go
          </Button>
          <IconButton
            variant="ghost"
            onClick={handleCloseJump}
            aria-label="Cancel jump to page"
          >
            <CloseIcon className="h-4 w-4" />
          </IconButton>
        </form>
      ) : null}

      {/* Bottom Prev / Page / Next Bar */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-bg/95 px-3 py-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={handlePrevPage}
          disabled={!canGoPrev || isLoadingDoc}
          className="flex min-w-[5.5rem] items-center justify-center gap-1 py-2.5 text-foreground"
        >
          <ChevronLeftIcon className="h-4 w-4" />
          <span>Prev</span>
        </Button>

        <button
          type="button"
          onClick={handleOpenJump}
          disabled={isLoadingDoc}
          className="rounded-xl border border-border bg-surface px-3 py-2 text-xs font-medium text-foreground transition hover:bg-border/40 disabled:opacity-60"
          title="Tap to jump to a page"
        >
          {totalPages !== null
            ? `Page ${currentPage} / ${totalPages}`
            : `Page ${currentPage}`}
        </button>

        <Button
          variant="primary"
          size="sm"
          onClick={handleNextPage}
          disabled={!canGoNext || isLoadingDoc}
          className="flex min-w-[5.5rem] items-center justify-center gap-1 py-2.5"
        >
          <span>Next</span>
          <ChevronRightIcon className="h-4 w-4" />
        </Button>
      </footer>
    </div>,
    document.body,
  );
}
