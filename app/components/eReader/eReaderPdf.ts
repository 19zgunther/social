"use client";

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export type PdfFitMode = "fit-width" | "fit-page";

const PDF_CACHE_DB_NAME = "social_ereader_pdf_cache";
const PDF_CACHE_DB_VERSION = 2;
const PDF_CACHE_STORE = "pdfs";
const PDF_THUMB_STORE = "thumbnails";
const THUMB_TARGET_WIDTH_PX = 160;
const MAX_CANVAS_PIXELS = 16_000_000;
const MAX_FIT_WIDTH_PX = 860;
const CANVAS_GUTTER_PX = 16;

type PdfJsModule = typeof import("pdfjs-dist");

type CachedPdfRecord = {
  pdf_id: string;
  blob: Blob;
  updated_at: number;
};

let pdfJsPromise: Promise<PdfJsModule> | null = null;
let pdfDbPromise: Promise<IDBDatabase> | null = null;

async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return mod;
    });
  }
  return pdfJsPromise;
}

function openPdfCacheDb(): Promise<IDBDatabase> {
  if (pdfDbPromise) {
    return pdfDbPromise;
  }
  pdfDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(PDF_CACHE_DB_NAME, PDF_CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PDF_CACHE_STORE)) {
        db.createObjectStore(PDF_CACHE_STORE, { keyPath: "pdf_id" });
      }
      if (!db.objectStoreNames.contains(PDF_THUMB_STORE)) {
        db.createObjectStore(PDF_THUMB_STORE, { keyPath: "pdf_id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open PDF cache DB."));
  });
  return pdfDbPromise;
}

export async function readCachedPdfBlob(pdfId: string): Promise<Blob | null> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return null;
  }
  try {
    const db = await openPdfCacheDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(PDF_CACHE_STORE, "readonly");
      const request = tx.objectStore(PDF_CACHE_STORE).get(pdfId);
      request.onsuccess = () => {
        const record = request.result as CachedPdfRecord | undefined;
        resolve(record?.blob ?? null);
      };
      request.onerror = () => reject(request.error ?? new Error("Failed to read cached PDF."));
    });
  } catch {
    return null;
  }
}

export async function cachePdfBlob(pdfId: string, blob: Blob): Promise<void> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return;
  }
  try {
    const db = await openPdfCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PDF_CACHE_STORE, "readwrite");
      tx.objectStore(PDF_CACHE_STORE).put({
        pdf_id: pdfId,
        blob,
        updated_at: Date.now(),
      } satisfies CachedPdfRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to cache PDF."));
    });
  } catch {
    // Best-effort cache; reading still works directly from S3 if IndexedDB fails.
  }
}

export async function deleteCachedPdfBlob(pdfId: string): Promise<void> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return;
  }
  try {
    const db = await openPdfCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PDF_CACHE_STORE, PDF_THUMB_STORE], "readwrite");
      tx.objectStore(PDF_CACHE_STORE).delete(pdfId);
      tx.objectStore(PDF_THUMB_STORE).delete(pdfId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to delete cached PDF."));
    });
  } catch {
    // Ignore cleanup failures.
  }
}

async function readCachedThumbBlob(pdfId: string): Promise<Blob | null> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return null;
  }
  try {
    const db = await openPdfCacheDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(PDF_THUMB_STORE, "readonly");
      const request = tx.objectStore(PDF_THUMB_STORE).get(pdfId);
      request.onsuccess = () => {
        const record = request.result as CachedPdfRecord | undefined;
        resolve(record?.blob ?? null);
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to read cached PDF thumbnail."));
    });
  } catch {
    return null;
  }
}

export async function cachePdfThumbnailBlob(pdfId: string, blob: Blob): Promise<void> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return;
  }
  try {
    const db = await openPdfCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PDF_THUMB_STORE, "readwrite");
      tx.objectStore(PDF_THUMB_STORE).put({
        pdf_id: pdfId,
        blob,
        updated_at: Date.now(),
      } satisfies CachedPdfRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("Failed to cache PDF thumbnail."));
    });
  } catch {
    // Best-effort cache.
  }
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

export async function getOrGeneratePdfThumbnail(input: {
  pdfId: string;
  pdfUrl?: string;
  signal?: AbortSignal;
}): Promise<Blob | null> {
  const cachedThumb = await readCachedThumbBlob(input.pdfId);
  if (cachedThumb) {
    return cachedThumb;
  }

  let pdfBlob = await readCachedPdfBlob(input.pdfId);
  if (!pdfBlob) {
    if (!input.pdfUrl) {
      return null;
    }
    const response = await fetch(input.pdfUrl, { signal: input.signal });
    if (!response.ok) {
      return null;
    }
    pdfBlob = await response.blob();
    void cachePdfBlob(input.pdfId, pdfBlob);
  }

  if (input.signal?.aborted) {
    return null;
  }

  try {
    const pdfjs = await getPdfJs();
    const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
    const loadingTask = pdfjs.getDocument({ data: bytes });
    const doc = await loadingTask.promise;
    const thumbBlob = await renderFirstPageThumbnailBlob(doc);
    await loadingTask.destroy();
    if (thumbBlob) {
      void cachePdfThumbnailBlob(input.pdfId, thumbBlob);
    }
    return thumbBlob;
  } catch {
    return null;
  }
}

export async function loadPdfDocument(input: {
  pdfId: string;
  pdfUrl: string;
  signal?: AbortSignal;
}): Promise<PDFDocumentProxy> {
  let blob = await readCachedPdfBlob(input.pdfId);
  if (!blob) {
    const response = await fetch(input.pdfUrl, { signal: input.signal });
    if (!response.ok) {
      throw new Error(`Failed to download PDF (HTTP ${response.status}).`);
    }
    blob = await response.blob();
    void cachePdfBlob(input.pdfId, blob);
  }

  const pdfjs = await getPdfJs();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes });
  return loadingTask.promise;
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
