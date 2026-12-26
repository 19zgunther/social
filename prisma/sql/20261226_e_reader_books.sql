-- Personal PDF E-Reader books table (purely per-user, no collaboration).
-- Review only — apply manually / via your usual SQL path.

CREATE TABLE IF NOT EXISTS "e_reader_books" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "pdf_id" UUID NOT NULL,
  "current_page" INTEGER NOT NULL DEFAULT 1,
  "total_pages" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_read_at" TIMESTAMPTZ(6),
  "last_reminded_at" TIMESTAMPTZ(6),
  CONSTRAINT "e_reader_books_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "e_reader_books_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "e_reader_books_user_id_last_opened_at_idx"
  ON "e_reader_books" ("user_id", "last_opened_at" DESC);

CREATE INDEX IF NOT EXISTS "e_reader_books_user_id_last_read_at_idx"
  ON "e_reader_books" ("user_id", "last_read_at" DESC);
