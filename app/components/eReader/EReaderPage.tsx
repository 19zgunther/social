"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
  type MutableRefObject,
} from "react";
import {
  BookIcon,
  CheckIcon,
  CloseIcon,
  DeleteIcon,
  EditIcon,
  UploadIcon,
} from "@/app/components/Icons";
import AnimatedModal, { useAnimatedModal } from "@/app/components/utils/AnimatedModal";
import BackButton from "@/app/components/utils/BackButton";
import { uploadBlobToSignedUploadUrl } from "@/app/components/utils/client_file_storage_utils";
import { useSwipeBackOverride } from "@/app/components/utils/useTabNavigation";
import { Button, IconButton, TextField } from "@/app/ui-components";
import type {
  ApiError,
  EReaderBookItem,
  EReaderBookResponse,
  EReaderBooksListResponse,
  EReaderOpenBookResponse,
  EReaderSignUploadResponse,
} from "@/app/types/interfaces";
import {
  cachePdfBlob,
  cachePdfThumbnailBlob,
  deleteCachedPdfBlob,
  getOrGeneratePdfThumbnail,
  inspectPdfUpload,
} from "./eReaderPdf";
import EReaderViewer from "./EReaderViewer";

const MAX_PDF_BYTES = 150 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;

type EReaderPageProps = {
  onBack: () => void;
  swipeBackOverrideRef: MutableRefObject<(() => void) | null>;
};

type OpenSession = {
  book: EReaderBookItem;
  pdfUrl: string;
};

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as ApiError;
    return payload.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

function titleFromPdfFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.pdf$/i, "");
  const cleaned = withoutExt.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  const base = cleaned || "Untitled Book";
  return base.slice(0, MAX_TITLE_LENGTH);
}

function isPdfFileCandidate(file: File): boolean {
  return (
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf")
  );
}

function computeProgressPercent(book: EReaderBookItem): number | null {
  if (!book.total_pages || book.total_pages <= 0) {
    return null;
  }
  const ratio = book.current_page / book.total_pages;
  return Math.min(100, Math.max(0, Math.round(ratio * 100)));
}

export default function EReaderPage({
  onBack,
  swipeBackOverrideRef,
}: EReaderPageProps) {
  const [books, setBooks] = useState<EReaderBookItem[]>([]);
  const [isLoadingBooks, setIsLoadingBooks] = useState(true);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [openingBookId, setOpeningBookId] = useState<string | null>(null);
  const [openSession, setOpenSession] = useState<OpenSession | null>(null);

  const [renamingBookId, setRenamingBookId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isSavingRename, setIsSavingRename] = useState(false);

  const [pendingDeleteBook, setPendingDeleteBook] = useState<EReaderBookItem | null>(null);
  const [isDeletingBook, setIsDeletingBook] = useState(false);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const deleteModal = useAnimatedModal();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const thumbAttemptedRef = useRef<Set<string>>(new Set());
  const thumbUrlsRef = useRef<Record<string, string>>({});
  thumbUrlsRef.current = thumbUrls;

  useSwipeBackOverride(swipeBackOverrideRef, onBack, openSession === null);

  useEffect(() => {
    return () => {
      for (const url of Object.values(thumbUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    const missing = books.filter(
      (book) =>
        !thumbUrlsRef.current[book.pdf_id] &&
        !thumbAttemptedRef.current.has(book.pdf_id),
    );
    if (missing.length === 0) {
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;

    const run = async () => {
      for (const book of missing) {
        if (cancelled) {
          return;
        }
        const blob = await getOrGeneratePdfThumbnail({
          pdfId: book.pdf_id,
          pdfUrl: book.pdf_url,
          signal: abortController.signal,
        });
        if (cancelled) {
          return;
        }
        thumbAttemptedRef.current.add(book.pdf_id);
        if (!blob) {
          continue;
        }
        const objectUrl = URL.createObjectURL(blob);
        setThumbUrls((previous) => {
          const existing = previous[book.pdf_id];
          if (existing) {
            URL.revokeObjectURL(existing);
          }
          return { ...previous, [book.pdf_id]: objectUrl };
        });
      }
    };

    void run();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [books]);

  const loadBooks = useCallback(async () => {
    setIsLoadingBooks(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/e-reader-books", {
        method: "GET",
      });
      if (!response.ok) {
        setErrorMessage(await readErrorMessage(response, "Failed to load books."));
        return;
      }
      const payload = (await response.json()) as EReaderBooksListResponse;
      setBooks(payload.books);
    } catch {
      setErrorMessage("Failed to load books.");
    } finally {
      setIsLoadingBooks(false);
    }
  }, []);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  const handleTriggerUpload = useCallback(() => {
    if (isUploading) {
      return;
    }
    fileInputRef.current?.click();
  }, [isUploading]);

  const handleFilesSelected = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const fileList = event.target.files;
      if (!fileList || fileList.length === 0) {
        return;
      }
      const selectedFiles = Array.from(fileList);
      event.target.value = "";

      setIsUploading(true);
      setErrorMessage("");
      setStatusMessage("");

      let uploadedCount = 0;
      const errors: string[] = [];

      try {
        for (let index = 0; index < selectedFiles.length; index += 1) {
          const file = selectedFiles[index];
          const title = titleFromPdfFileName(file.name);

          if (!isPdfFileCandidate(file)) {
            errors.push(`"${file.name}" is not a PDF.`);
            continue;
          }
          if (file.size <= 0) {
            errors.push(`"${file.name}" is empty.`);
            continue;
          }
          if (file.size > MAX_PDF_BYTES) {
            errors.push(`"${file.name}" exceeds the 150 MB limit.`);
            continue;
          }

          const progressPrefix =
            selectedFiles.length > 1
              ? `Uploading ${index + 1} of ${selectedFiles.length}: `
              : "Uploading ";
          setUploadStatus(`${progressPrefix}${title}…`);

          try {
            const { totalPages, thumbnailBlob } = await inspectPdfUpload(file);

            const signResponse = await fetch("/api/e-reader-books", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "sign_upload" }),
            });
            if (!signResponse.ok) {
              throw new Error(
                await readErrorMessage(signResponse, "Could not start PDF upload."),
              );
            }
            const signPayload = (await signResponse.json()) as EReaderSignUploadResponse;

            await uploadBlobToSignedUploadUrl(
              signPayload.signed_upload_url,
              file,
              "application/pdf",
            );

            await cachePdfBlob(signPayload.pdf_id, file);
            if (thumbnailBlob) {
              await cachePdfThumbnailBlob(signPayload.pdf_id, thumbnailBlob);
              const thumbUrl = URL.createObjectURL(thumbnailBlob);
              thumbAttemptedRef.current.add(signPayload.pdf_id);
              setThumbUrls((previous) => ({
                ...previous,
                [signPayload.pdf_id]: thumbUrl,
              }));
            }

            const createResponse = await fetch("/api/e-reader-books", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "create",
                pdf_id: signPayload.pdf_id,
                title,
                total_pages: totalPages,
              }),
            });
            if (!createResponse.ok) {
              throw new Error(
                await readErrorMessage(createResponse, "Could not save book."),
              );
            }
            const createdPayload = (await createResponse.json()) as EReaderBookResponse;
            setBooks((previous) => [createdPayload.book, ...previous]);
            uploadedCount += 1;
          } catch (uploadError) {
            const message =
              uploadError instanceof Error ? uploadError.message : "Upload failed.";
            errors.push(`"${title}": ${message}`);
          }
        }
      } finally {
        setIsUploading(false);
        setUploadStatus("");
      }

      if (uploadedCount > 0) {
        setStatusMessage(
          uploadedCount === 1
            ? "Book uploaded."
            : `${uploadedCount} books uploaded.`,
        );
      }
      if (errors.length > 0) {
        setErrorMessage(errors.join(" "));
      }
    },
    [],
  );

  const handleOpenBook = useCallback(
    async (book: EReaderBookItem) => {
      if (openingBookId || renamingBookId === book.id) {
        return;
      }
      setOpeningBookId(book.id);
      setErrorMessage("");
      setStatusMessage("");

      try {
        const response = await fetch("/api/e-reader-books", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "open",
            book_id: book.id,
          }),
        });
        if (!response.ok) {
          setErrorMessage(await readErrorMessage(response, "Could not open book."));
          return;
        }
        const payload = (await response.json()) as EReaderOpenBookResponse;
        setBooks((previous) => [
          payload.book,
          ...previous.filter((item) => item.id !== payload.book.id),
        ]);
        setOpenSession({
          book: payload.book,
          pdfUrl: payload.pdf_url,
        });
      } catch {
        setErrorMessage("Could not open book.");
      } finally {
        setOpeningBookId(null);
      }
    },
    [openingBookId, renamingBookId],
  );

  const handleBookUpdated = useCallback((updatedBook: EReaderBookItem) => {
    setBooks((previous) =>
      previous.map((item) => (item.id === updatedBook.id ? updatedBook : item)),
    );
    setOpenSession((previous) =>
      previous && previous.book.id === updatedBook.id
        ? { ...previous, book: updatedBook }
        : previous,
    );
  }, []);

  const handleCloseViewer = useCallback(() => {
    setOpenSession(null);
  }, []);

  const handleStartRename = useCallback(
    (event: MouseEvent<HTMLButtonElement>, book: EReaderBookItem) => {
      event.stopPropagation();
      setRenamingBookId(book.id);
      setRenameDraft(book.title);
      setErrorMessage("");
    },
    [],
  );

  const handleCancelRename = useCallback(() => {
    setRenamingBookId(null);
    setRenameDraft("");
  }, []);

  const handleSubmitRename = useCallback(
    async (event: FormEvent<HTMLFormElement>, bookId: string) => {
      event.preventDefault();
      if (isSavingRename) {
        return;
      }
      const nextTitle = renameDraft.trim();
      if (!nextTitle) {
        setErrorMessage("Book name cannot be empty.");
        return;
      }
      if (nextTitle.length > MAX_TITLE_LENGTH) {
        setErrorMessage(`Book name must be ${MAX_TITLE_LENGTH} characters or fewer.`);
        return;
      }

      setIsSavingRename(true);
      setErrorMessage("");
      try {
        const response = await fetch("/api/e-reader-books", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            book_id: bookId,
            title: nextTitle,
          }),
        });
        if (!response.ok) {
          setErrorMessage(await readErrorMessage(response, "Could not rename book."));
          return;
        }
        const payload = (await response.json()) as EReaderBookResponse;
        handleBookUpdated(payload.book);
        setRenamingBookId(null);
        setRenameDraft("");
        setStatusMessage("Book renamed.");
      } catch {
        setErrorMessage("Could not rename book.");
      } finally {
        setIsSavingRename(false);
      }
    },
    [handleBookUpdated, isSavingRename, renameDraft],
  );

  const handleRequestDelete = useCallback(
    (event: MouseEvent<HTMLButtonElement>, book: EReaderBookItem) => {
      event.stopPropagation();
      setPendingDeleteBook(book);
      deleteModal.open();
    },
    [deleteModal],
  );

  const handleCloseDeleteModal = useCallback(() => {
    if (isDeletingBook) {
      return;
    }
    deleteModal.close({
      onClosed: () => {
        setPendingDeleteBook(null);
      },
    });
  }, [deleteModal, isDeletingBook]);

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingDeleteBook || isDeletingBook) {
      return;
    }
    setIsDeletingBook(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/e-reader-books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          book_id: pendingDeleteBook.id,
        }),
      });
      if (!response.ok) {
        setErrorMessage(await readErrorMessage(response, "Could not delete book."));
        return;
      }
      const deletedBook = pendingDeleteBook;
      setBooks((previous) => previous.filter((item) => item.id !== deletedBook.id));
      void deleteCachedPdfBlob(deletedBook.pdf_id);
      thumbAttemptedRef.current.delete(deletedBook.pdf_id);
      setThumbUrls((previous) => {
        const existing = previous[deletedBook.pdf_id];
        if (!existing) {
          return previous;
        }
        URL.revokeObjectURL(existing);
        const next = { ...previous };
        delete next[deletedBook.pdf_id];
        return next;
      });
      setStatusMessage(`Deleted "${deletedBook.title}".`);
      deleteModal.close({
        onClosed: () => {
          setPendingDeleteBook(null);
        },
      });
    } catch {
      setErrorMessage("Could not delete book.");
    } finally {
      setIsDeletingBook(false);
    }
  }, [deleteModal, isDeletingBook, pendingDeleteBook]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-3">
        <BackButton onBack={onBack} />
        <h1 className="text-lg font-semibold text-foreground">E-Reader</h1>
        <Button
          variant="primary"
          size="sm"
          onClick={handleTriggerUpload}
          disabled={isUploading}
          className="inline-flex items-center gap-1.5"
        >
          <UploadIcon className="h-3.5 w-3.5" />
          <span>{isUploading ? "Uploading…" : "Add PDF"}</span>
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={handleFilesSelected}
          className="hidden"
        />
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4">
        {uploadStatus ? (
          <div className="mb-3 rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs font-medium text-foreground">
            {uploadStatus}
          </div>
        ) : null}

        {errorMessage ? (
          <div className="mb-3 rounded-xl border border-danger-fill/50 bg-danger-fill/10 px-3.5 py-2.5 text-xs text-danger">
            {errorMessage}
          </div>
        ) : null}

        {isLoadingBooks ? (
          <p className="py-8 text-center text-sm text-muted">Loading library…</p>
        ) : books.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-surface/60 px-6 py-10 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <BookIcon className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-foreground">No books yet</p>
            <p className="mt-1 max-w-xs text-xs text-muted">
              Upload a PDF book to read page by page and automatically keep your place.
            </p>
            <Button
              variant="primary"
              size="sm"
              onClick={handleTriggerUpload}
              disabled={isUploading}
              className="mt-4 inline-flex items-center gap-1.5"
            >
              <UploadIcon className="h-4 w-4" />
              <span>Upload PDF</span>
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {books.map((book) => {
              const isRenaming = renamingBookId === book.id;
              const isOpening = openingBookId === book.id;
              const progressPercent = computeProgressPercent(book);

              if (isRenaming) {
                return (
                  <form
                    key={book.id}
                    onSubmit={(event) => {
                      void handleSubmitRename(event, book.id);
                    }}
                    className="rounded-xl border border-accent bg-surface p-3.5"
                  >
                    <p className="mb-2 text-xs font-medium text-muted">Rename book</p>
                    <div className="flex items-center gap-2">
                      <TextField
                        type="text"
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        maxLength={MAX_TITLE_LENGTH}
                        placeholder="Book title"
                        className="min-w-0 flex-1"
                        autoFocus
                      />
                      <IconButton
                        type="submit"
                        variant="bordered"
                        disabled={isSavingRename}
                        aria-label="Save name"
                        title="Save"
                      >
                        <CheckIcon className="h-4 w-4 text-accent" />
                      </IconButton>
                      <IconButton
                        type="button"
                        variant="ghost"
                        onClick={handleCancelRename}
                        disabled={isSavingRename}
                        aria-label="Cancel rename"
                        title="Cancel"
                      >
                        <CloseIcon className="h-4 w-4" />
                      </IconButton>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={book.id}
                  className="flex items-stretch rounded-xl border border-border bg-surface transition hover:border-accent/60"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void handleOpenBook(book);
                    }}
                    disabled={openingBookId !== null}
                    className="flex min-w-0 flex-1 items-center gap-3 p-3.5 text-left disabled:opacity-60"
                  >
                    <span className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-accent/15 text-accent shadow-sm">
                      {thumbUrls[book.pdf_id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrls[book.pdf_id]}
                          alt=""
                          className="h-full w-full bg-white object-cover object-top"
                        />
                      ) : (
                        <BookIcon className="h-5 w-5" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block line-clamp-2 text-sm font-semibold text-foreground">
                        {book.title}
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        {isOpening
                          ? "Opening…"
                          : book.total_pages !== null
                            ? `Page ${book.current_page} of ${book.total_pages}${
                                progressPercent !== null ? ` · ${progressPercent}%` : ""
                              }`
                            : `Page ${book.current_page}`}
                      </span>
                      {progressPercent !== null ? (
                        <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-border">
                          <span
                            className="block h-full rounded-full bg-accent transition-all"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </span>
                      ) : null}
                    </span>
                  </button>

                  <div className="flex shrink-0 flex-col items-center justify-center gap-1 border-l border-border/60 px-2 py-2">
                    <IconButton
                      variant="ghost"
                      onClick={(event) => handleStartRename(event, book)}
                      aria-label={`Rename ${book.title}`}
                      title="Rename"
                    >
                      <EditIcon className="h-4 w-4" />
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      onClick={(event) => handleRequestDelete(event, book)}
                      aria-label={`Delete ${book.title}`}
                      title="Delete"
                    >
                      <DeleteIcon className="h-4 w-4 text-danger" />
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {statusMessage ? (
        <div className="shrink-0 border-t border-border px-4 py-3">
          <p className="text-xs text-muted">{statusMessage}</p>
        </div>
      ) : null}

      {openSession ? (
        <EReaderViewer
          book={openSession.book}
          pdfUrl={openSession.pdfUrl}
          onBookUpdated={handleBookUpdated}
          onClose={handleCloseViewer}
        />
      ) : null}

      <AnimatedModal
        isPresented={deleteModal.isPresented}
        isClosing={deleteModal.isClosing}
        onClose={handleCloseDeleteModal}
        closeDisabled={isDeletingBook}
        ariaLabel="Delete book"
        title="Delete book?"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-4 px-4 py-4">
          <p className="text-sm text-muted">
            Remove{" "}
            <span className="font-semibold text-foreground">
              {pendingDeleteBook?.title ?? "this book"}
            </span>{" "}
            and its PDF from your library? This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCloseDeleteModal}
              disabled={isDeletingBook}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleConfirmDelete}
              disabled={isDeletingBook}
            >
              {isDeletingBook ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </div>
      </AnimatedModal>
    </div>
  );
}
