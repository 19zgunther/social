-- Optional session type for a workout (push day, running, lifting, etc).
-- Review only — apply manually / via your usual SQL path.

ALTER TABLE "workouts"
  ADD COLUMN IF NOT EXISTS "session_type" TEXT;
