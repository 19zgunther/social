"use client";

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  deleteCachedImageBlob,
  getImageBlob,
  getImageUrlFromCache,
  imageCache,
  putCachedImageBlob,
} from "@/app/lib/imageCache";

export type PdfFitMode = "fit-width" | "fit-page";

const THUMB_KEY_PREFIX = "ereader-thumb:";
const THUMB_TARGET_WIDTH_PX = 160;
const MAX_CANVAS_PIXELS = 16_000_000;
const MAX_FIT_WIDTH_PX = 860;
const CANVAS_GUTTER_PX = 16;

type PdfJsModule = typeof import("pdfjs-dist");

let pdfJsPromise: Promise<PdfJsModule> | null = null;
const inFlightThumbById = new Map<string, Promise<string | null>>();

async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return mod;
    });
  }
  return pdfJsPromise;
}

export function getCachedPdfThumbUrl(pdfId: string): string | undefined {
  return getImageUrlFromCache(`${THUMB_KEY_PREFIX}${pdfId}`);
}

export async function cacheUploadedPdfAssets(input: {
  pdfId: string;
  file: File;
  thumbnailBlob: Blob | null;
}): Promise<string | null> {
  await putCachedImageBlob(input.pdfId, input.file);
  if (!input.thumbnailBlob) {
    return null;
  }
  return putCachedImageBlob(`${THUMB_KEY_PREFIX}${input.pdfId}`, input.thumbnailBlob);
}

export async function deleteCachedPdfAssets(pdfId: string): Promise<void> {
  inFlightThumbById.delete(pdfId);
  await Promise.all([
    deleteCachedImageBlob(pdfId),
    deleteCachedImageBlob(`${THUMB_KEY_PREFIX}${pdfId}`),
  ]);
}

async function renderFirstPageThumbnailBlob(
  pdfDoc: PDFDocumentProxy,
): Promise<Blob | null> {
  try {
    const page = await pdfDoc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    if (baseViewport.width <= 0 || baseViewport.height <= 0) {
      return null;
    }

    const scale = THUMB_TARGET_WIDTH_PX / baseViewport.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    const renderTask = page.render({
      canvas,
      viewport,
      background: "rgb(255,255,255)",
    });
    await renderTask.promise;

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (blob) => resolve(blob),
        "image/jpeg",
        0.82,
      );
    });
  } catch {
    return null;
  }
}

export async function inspectPdfUpload(file: File): Promise<{
  totalPages: number | null;
  thumbnailBlob: Blob | null;
}> {
  try {
    const pdfjs = await getPdfJs();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({ data: bytes });
    const doc = await loadingTask.promise;
    const count = doc.numPages;
    const thumbnailBlob = await renderFirstPageThumbnailBlob(doc);
    await loadingTask.destroy();
    return {
      totalPages: Number.isInteger(count) && count >= 1 ? count : null,
      thumbnailBlob,
    };
  } catch {
    return { totalPages: null, thumbnailBlob: null };
  }
}

/**
 * Returns a memoized object URL for page 1 of the PDF using the shared imageCache:
 * memory memo -> IndexedDB thumbnail -> IndexedDB PDF -> single deduplicated S3 GET.
 */
export async function getOrGeneratePdfThumbnailUrl(input: {
  pdfId: string;
  pdfUrl?: string;
}): Promise<string | null> {
  const thumbKey = `${THUMB_KEY_PREFIX}${input.pdfId}`;
  const memo = getImageUrlFromCache(thumbKey);
  if (memo) {
    return memo;
  }

  const existingInFlight = inFlightThumbById.get(input.pdfId);
  if (existingInFlight) {
    return existingInFlight;
  }

  async function loadOrGenerateThumb(): Promise<string | null> {
    const cachedThumbUrl = await imageCache({
      signedUrl: null,
      imageId: thumbKey,
    });
    if (cachedThumbUrl) {
      return cachedThumbUrl;
    }

    const pdfBlob = await getImageBlob({
      signedUrl: input.pdfUrl ?? null,
      imageId: input.pdfId,
    });
    if (!pdfBlob) {
      return null;
    }

    try {
      const pdfjs = await getPdfJs();
      const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
      const loadingTask = pdfjs.getDocument({ data: bytes });
      const doc = await loadingTask.promise;
      const thumbBlob = await renderFirstPageThumbnailBlob(doc);
      await loadingTask.destroy();
      if (!thumbBlob) {
        return null;
      }
      return await putCachedImageBlob(thumbKey, thumbBlob);
    } catch {
      return null;
    }
  }

  const task = loadOrGenerateThumb().finally(() => {
    inFlightThumbById.delete(input.pdfId);
  });

  inFlightThumbById.set(input.pdfId, task);
  return task;
}

export async function loadPdfDocument(input: {
  pdfId: string;
  pdfUrl: string;
  signal?: AbortSignal;
}): Promise<PDFDocumentProxy> {
  const blob = await getImageBlob({
    signedUrl: input.pdfUrl,
    imageId: input.pdfId,
  });
  if (input.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (!blob) {
    throw new Error("Failed to download PDF.");
  }

  const pdfjs = await getPdfJs();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const doc = await loadingTask.promise;

  // Populate thumbnail cache passively if missing (uses already-loaded doc, zero S3 GET).
  const thumbKey = `${THUMB_KEY_PREFIX}${input.pdfId}`;
  if (!getImageUrlFromCache(thumbKey)) {
    void imageCache({ signedUrl: null, imageId: thumbKey }).then(async (existingUrl) => {
      if (existingUrl) {
        return;
      }
      const thumbBlob = await renderFirstPageThumbnailBlob(doc);
      if (thumbBlob) {
        await putCachedImageBlob(thumbKey, thumbBlob);
      }
    });
  }

  return doc;
}

export function isRenderCancelledError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const named = error as { name?: string };
  return named.name === "RenderingCancelledException";
}

export async function startRenderPdfPage(input: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  canvas: HTMLCanvasElement;
  containerWidth: number;
  containerHeight: number;
  fitMode: PdfFitMode;
  zoom: number;
}): Promise<RenderTask> {
  const page = await input.pdfDoc.getPage(input.pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });

  const availW = Math.max(120, input.containerWidth - CANVAS_GUTTER_PX);
  const availH = Math.max(120, input.containerHeight - CANVAS_GUTTER_PX);

  const widthTarget = Math.min(availW, MAX_FIT_WIDTH_PX);
  const baseScale =
    input.fitMode === "fit-page"
      ? Math.min(availW / baseViewport.width, availH / baseViewport.height)
      : widthTarget / baseViewport.width;

  const cssScale = Math.min(5, Math.max(0.2, baseScale * input.zoom));
  const viewport = page.getViewport({ scale: cssScale });

  const desiredDpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const rawPixels = viewport.width * viewport.height * desiredDpr * desiredDpr;
  const outputScale =
    rawPixels > MAX_CANVAS_PIXELS
      ? Math.max(1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, viewport.width * viewport.height)))
      : desiredDpr;

  const cssWidth = Math.max(1, Math.floor(viewport.width));
  const cssHeight = Math.max(1, Math.floor(viewport.height));

  input.canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
  input.canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
  input.canvas.style.width = `${cssWidth}px`;
  input.canvas.style.height = `${cssHeight}px`;

  return page.render({
    canvas: input.canvas,
    viewport,
    transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
  });
}

export async function extractPdfPageText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const textContent = await page.getTextContent();

  const lines: string[] = [];
  let currentLine = "";

  for (const item of textContent.items) {
    if (!("str" in item)) {
      continue;
    }
    const piece = item.str;
    if (piece.length > 0) {
      if (
        currentLine.length > 0 &&
        !/\s$/.test(currentLine) &&
        !/^\s/.test(piece)
      ) {
        currentLine += " ";
      }
      currentLine += piece;
    }
    if (item.hasEOL) {
      const trimmedLine = currentLine.trim();
      if (trimmedLine) {
        lines.push(trimmedLine);
      }
      currentLine = "";
    }
  }

  const trailingLine = currentLine.trim();
  if (trailingLine) {
    lines.push(trailingLine);
  }

  let combined = "";
  for (const line of lines) {
    if (!combined) {
      combined = line;
      continue;
    }
    if (/[A-Za-z]-$/.test(combined) && /^[a-z]/.test(line)) {
      combined = `${combined.slice(0, -1)}${line}`;
    } else {
      combined = `${combined} ${line}`;
    }
  }

  return combined.replace(/\s+/g, " ").trim();
}
