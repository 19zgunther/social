-- Dev scale takes for pitch-tracker tuning (one row per recording, includes raw WAV).
-- Review only — apply manually / via your usual SQL path.

CREATE TABLE IF NOT EXISTS "sheet_music_scale_recordings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "user_id" UUID NOT NULL,
  "key_id" TEXT NOT NULL,
  "scale_type" TEXT NOT NULL DEFAULT 'major',
  "direction" TEXT NOT NULL DEFAULT 'ascending',
  "start_midi" INTEGER NOT NULL,
  "expected_midis" JSON NOT NULL,
  "detected_events" JSON NOT NULL,
  "analysis_frames" JSON,
  "sample_rate" INTEGER NOT NULL,
  "duration_ms" INTEGER NOT NULL,
  "wav_base64" TEXT NOT NULL,
  CONSTRAINT "sheet_music_scale_recordings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sheet_music_scale_recordings_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "sheet_music_scale_recordings_user_id_idx"
  ON "sheet_music_scale_recordings" ("user_id");

CREATE INDEX IF NOT EXISTS "sheet_music_scale_recordings_created_at_idx"
  ON "sheet_music_scale_recordings" ("created_at" DESC);
