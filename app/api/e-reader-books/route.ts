import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { authCheck } from "@/app/api/auth_utils";
import {
  createSignedMainBucketUploadUrl,
  deleteMainBucketUserObject,
  getSignedMainBucketImageUrl,
  mainBucketUserObjectExists,
} from "@/app/api/server_file_storage_utils";
import { logErrorDump } from "@/app/lib/errorLog";
import { prisma } from "@/app/lib/prisma";
import { registerStorageObject } from "@/app/lib/storageObjects";
import type {
  EReaderBookItem,
  EReaderBookResponse,
  EReaderBooksListResponse,
  EReaderOpenBookResponse,
  EReaderSignUploadResponse,
} from "@/app/types/interfaces";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_TITLE_LENGTH = 200;

type BookRow = {
  id: string;
  title: string;
  pdf_id: string;
  current_page: number;
  total_pages: number | null;
  created_at: Date;
  updated_at: Date;
  last_opened_at: Date;
  last_read_at: Date | null;
};

const BOOK_SELECT = {
  id: true,
  title: true,
  pdf_id: true,
  current_page: true,
  total_pages: true,
  created_at: true,
  updated_at: true,
  last_opened_at: true,
  last_read_at: true,
} as const;

type EReaderPostRequest =
  | { action: "sign_upload" }
  | {
      action: "create";
      pdf_id?: string;
      title?: string;
      total_pages?: number | null;
    }
  | {
      action: "open";
      book_id?: string;
    }
  | {
      action: "update";
      book_id?: string;
      title?: string;
      current_page?: number;
      total_pages?: number | null;
    }
  | {
      action: "delete";
      book_id?: string;
    };

function serializeBook(row: BookRow): EReaderBookItem {
  return {
    id: row.id,
    title: row.title,
    pdf_id: row.pdf_id,
    current_page: row.current_page,
    total_pages: row.total_pages,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    last_opened_at: row.last_opened_at.toISOString(),
    last_read_at: row.last_read_at ? row.last_read_at.toISOString() : null,
  };
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return null;
  }
  return value;
}

export async function GET(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const rows = await prisma.e_reader_books.findMany({
      where: { user_id: authResult.user_id },
      orderBy: [{ last_opened_at: "desc" }, { created_at: "desc" }],
      select: BOOK_SELECT,
    });

    const books = await Promise.all(
      rows.map(async (row) => {
        let pdfUrl: string | undefined;
        try {
          pdfUrl = await getSignedMainBucketImageUrl({
            userId: authResult.user_id,
            imageId: row.pdf_id,
            backend: "s3",
          });
        } catch (signError) {
          console.error("e_reader_book_list_sign_failed", row.pdf_id, signError);
        }
        return {
          ...serializeBook(row),
          ...(pdfUrl ? { pdf_url: pdfUrl } : {}),
        };
      }),
    );

    const payload: EReaderBooksListResponse = {
      books,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("e_reader_books_list_failed", error);
    void logErrorDump({
      userId: authResult.user_id,
      userName: authResult.username,
      key: "e_reader_books_list",
      error,
    });
    return NextResponse.json(
      { error: { code: "e_reader_books_list_failed", message: "Failed to load books." } },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Partial<EReaderPostRequest>;

    if (body.action === "sign_upload") {
      const pdfId = randomUUID();
      const signed = await createSignedMainBucketUploadUrl({
        userId: authResult.user_id,
        imageId: pdfId,
        mimeType: "application/pdf",
      });
      const payload: EReaderSignUploadResponse = {
        pdf_id: pdfId,
        signed_upload_url: signed.signedUrl,
      };
      return NextResponse.json(payload, { status: 200 });
    }

    if (body.action === "create") {
      const pdfId = typeof body.pdf_id === "string" ? body.pdf_id.trim() : "";
      if (!pdfId || !UUID_RE.test(pdfId)) {
        return NextResponse.json(
          { error: { code: "invalid_request", message: "pdf_id must be a valid UUID." } },
          { status: 400 },
        );
      }

      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > MAX_TITLE_LENGTH) {
        return NextResponse.json(
          {
            error: {
              code: "invalid_request",
              message: `Title must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
            },
          },
          { status: 400 },
        );
      }

      const totalPages =
        body.total_pages === undefined || body.total_pages === null
          ? null
          : parsePositiveInt(body.total_pages);
      if (body.total_pages !== undefined && body.total_pages !== null && totalPages === null) {
        return NextResponse.json(
          { error: { code: "invalid_request", message: "total_pages must be a positive integer." } },
          { status: 400 },
        );
      }

      const uploaded = await mainBucketUserObjectExists({
        userId: authResult.user_id,
        imageId: pdfId,
      });
      if (!uploaded) {
        return NextResponse.json(
          {
            error: {
              code: "upload_incomplete",
              message: "Uploaded PDF object was not found in storage.",
            },
          },
          { status: 400 },
        );
      }

      try {
        await registerStorageObject({
          id: pdfId,
          backend: "s3",
          pathKind: "user",
          ownerId: authResult.user_id,
        });
      } catch (error) {
        if (error instanceof Error && error.message === "storage_object_conflict") {
          return NextResponse.json(
            {
              error: {
                code: "storage_object_conflict",
                message: "pdf_id is already registered to a different owner.",
              },
            },
            { status: 409 },
          );
        }
        throw error;
      }

      const now = new Date();
      const created = await prisma.e_reader_books.create({
        data: {
          user_id: authResult.user_id,
          title,
          pdf_id: pdfId,
          current_page: 1,
          total_pages: totalPages,
          created_at: now,
          updated_at: now,
          last_opened_at: now,
        },
        select: BOOK_SELECT,
      });

      const payload: EReaderBookResponse = {
        book: serializeBook(created),
      };
      return NextResponse.json(payload, { status: 200 });
    }

    if (body.action === "open") {
      const bookId = typeof body.book_id === "string" ? body.book_id.trim() : "";
      if (!bookId || !UUID_RE.test(bookId)) {
        return NextResponse.json(
          { error: { code: "invalid_request", message: "book_id must be a valid UUID." } },
          { status: 400 },
        );
      }

      const existing = await prisma.e_reader_books.findFirst({
        where: { id: bookId, user_id: authResult.user_id },
        select: {
          id: true,
          pdf_id: true,
        },
      });
      if (!existing) {
        return NextResponse.json(
          { error: { code: "not_found", message: "Book not found." } },
          { status: 404 },
        );
      }

      const updated = await prisma.e_reader_books.update({
        where: { id: existing.id },
        data: { last_opened_at: new Date() },
        select: BOOK_SELECT,
      });

      const pdfUrl = await getSignedMainBucketImageUrl({
        userId: authResult.user_id,
        imageId: updated.pdf_id,
        backend: "s3",
      });

      const payload: EReaderOpenBookResponse = {
        book: serializeBook(updated),
        pdf_url: pdfUrl,
      };
      return NextResponse.json(payload, { status: 200 });
    }

    if (body.action === "update") {
      const bookId = typeof body.book_id === "string" ? body.book_id.trim() : "";
      if (!bookId || !UUID_RE.test(bookId)) {
        return NextResponse.json(
          { error: { code: "invalid_request", message: "book_id must be a valid UUID." } },
          { status: 400 },
        );
      }

      const existing = await prisma.e_reader_books.findFirst({
        where: { id: bookId, user_id: authResult.user_id },
        select: {
          id: true,
          current_page: true,
          total_pages: true,
        },
      });
      if (!existing) {
        return NextResponse.json(
          { error: { code: "not_found", message: "Book not found." } },
          { status: 404 },
        );
      }

      const now = new Date();
      const updateData: {
        title?: string;
        current_page?: number;
        total_pages?: number | null;
        updated_at: Date;
        last_opened_at?: Date;
        last_read_at?: Date;
      } = {
        updated_at: now,
      };

      if (body.title !== undefined) {
        const nextTitle = typeof body.title === "string" ? body.title.trim() : "";
        if (!nextTitle || nextTitle.length > MAX_TITLE_LENGTH) {
          return NextResponse.json(
            {
              error: {
                code: "invalid_request",
                message: `Title must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
              },
            },
            { status: 400 },
          );
        }
        updateData.title = nextTitle;
      }

      let effectiveTotalPages = existing.total_pages;
      if (body.total_pages !== undefined) {
        if (body.total_pages === null) {
          updateData.total_pages = null;
          effectiveTotalPages = null;
        } else {
          const parsedTotal = parsePositiveInt(body.total_pages);
          if (parsedTotal === null) {
            return NextResponse.json(
              {
                error: {
                  code: "invalid_request",
                  message: "total_pages must be a positive integer.",
                },
              },
              { status: 400 },
            );
          }
          updateData.total_pages = parsedTotal;
          effectiveTotalPages = parsedTotal;
        }
      }

      if (body.current_page !== undefined) {
        const parsedPage = parsePositiveInt(body.current_page);
        if (parsedPage === null) {
          return NextResponse.json(
            {
              error: {
                code: "invalid_request",
                message: "current_page must be a positive integer.",
              },
            },
            { status: 400 },
          );
        }
        const clampedPage =
          effectiveTotalPages !== null ? Math.min(parsedPage, effectiveTotalPages) : parsedPage;
        updateData.current_page = clampedPage;
        updateData.last_opened_at = now;
        if (clampedPage !== existing.current_page) {
          updateData.last_read_at = now;
        }
      } else if (
        effectiveTotalPages !== null &&
        existing.current_page > effectiveTotalPages
      ) {
        updateData.current_page = effectiveTotalPages;
      }

      const updated = await prisma.e_reader_books.update({
        where: { id: existing.id },
        data: updateData,
        select: BOOK_SELECT,
      });

      const payload: EReaderBookResponse = {
        book: serializeBook(updated),
      };
      return NextResponse.json(payload, { status: 200 });
    }

    if (body.action === "delete") {
      const bookId = typeof body.book_id === "string" ? body.book_id.trim() : "";
      if (!bookId || !UUID_RE.test(bookId)) {
        return NextResponse.json(
          { error: { code: "invalid_request", message: "book_id must be a valid UUID." } },
          { status: 400 },
        );
      }

      const existing = await prisma.e_reader_books.findFirst({
        where: { id: bookId, user_id: authResult.user_id },
        select: { id: true, pdf_id: true },
      });
      if (!existing) {
        return NextResponse.json(
          { error: { code: "not_found", message: "Book not found." } },
          { status: 404 },
        );
      }

      await prisma.e_reader_books.delete({
        where: { id: existing.id },
      });

      try {
        await deleteMainBucketUserObject({
          userId: authResult.user_id,
          imageId: existing.pdf_id,
        });
      } catch (storageError) {
        console.error("e_reader_book_storage_delete_failed", existing.pdf_id, storageError);
      }

      try {
        await prisma.storage_objects.deleteMany({
          where: { id: existing.pdf_id, owner_id: authResult.user_id },
        });
      } catch (registryError) {
        console.error("e_reader_book_registry_delete_failed", existing.pdf_id, registryError);
      }

      return NextResponse.json({ deleted: true }, { status: 200 });
    }

    return NextResponse.json(
      { error: { code: "invalid_request", message: "Unsupported action." } },
      { status: 400 },
    );
  } catch (error) {
    console.error("e_reader_books_post_failed", error);
    void logErrorDump({
      userId: authResult.user_id,
      userName: authResult.username,
      key: "e_reader_books_post",
      error,
    });
    return NextResponse.json(
      { error: { code: "e_reader_books_failed", message: "E-Reader request failed." } },
      { status: 500 },
    );
  }
}
