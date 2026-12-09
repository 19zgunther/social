-- Workout card engagement (reactions now; comments/likes later — same JSON shape as posts).
-- Review only — apply manually / via your usual SQL path.

ALTER TABLE "workouts"
  ADD COLUMN IF NOT EXISTS "comments_data" JSON NOT NULL DEFAULT '{}';
