-- Daily AI workout overview: one title + suggestion bullets row per generation.
-- Review only — apply manually / via your usual SQL path.

CREATE TABLE IF NOT EXISTS "workout_daily_overviews" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at" TIMESTAMPTZ(6),
  "title" TEXT NOT NULL,
  "suggestions" JSON NOT NULL,
  CONSTRAINT "workout_daily_overviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workout_daily_overviews_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "workout_daily_overviews_user_id_created_at_idx"
  ON "workout_daily_overviews" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "workout_daily_overviews_user_deleted_created_idx"
  ON "workout_daily_overviews" ("user_id", "deleted_at", "created_at" DESC);
