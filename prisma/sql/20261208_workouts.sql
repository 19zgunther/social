-- Workouts tab: optional feature flag + groups + workouts.
-- Review only — apply manually / via your usual SQL path.

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "show_workouts_tab" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "workout_groups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "name" TEXT NOT NULL,
  CONSTRAINT "workout_groups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workout_groups_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "workout_groups_created_by_idx"
  ON "workout_groups" ("created_by");

CREATE TABLE IF NOT EXISTS "workout_group_memberships" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workout_group_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "invited_by" UUID NOT NULL,
  "invited_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "accepted" BOOLEAN,
  "accepted_at" TIMESTAMPTZ(6),
  "wants_to_receive_notifications" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "workout_group_memberships_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workout_group_memberships_workout_group_id_fkey"
    FOREIGN KEY ("workout_group_id") REFERENCES "workout_groups" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "workout_group_memberships_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "workout_group_memberships_invited_by_fkey"
    FOREIGN KEY ("invited_by") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "workout_group_memberships_group_user_key"
    UNIQUE ("workout_group_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "workout_group_memberships_user_id_idx"
  ON "workout_group_memberships" ("user_id");

CREATE INDEX IF NOT EXISTS "workout_group_memberships_group_accepted_idx"
  ON "workout_group_memberships" ("workout_group_id", "accepted");

CREATE TABLE IF NOT EXISTS "workouts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "started_at" TIMESTAMPTZ(6) NOT NULL,
  "ended_at" TIMESTAMPTZ(6),
  "title" TEXT,
  "activity_data" JSON NOT NULL DEFAULT '{}',
  "photo_id" UUID,
  "comments_data" JSON NOT NULL DEFAULT '{}',
  "activity_updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "workouts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workouts_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "workouts_user_id_started_at_idx"
  ON "workouts" ("user_id", "started_at" DESC);

CREATE INDEX IF NOT EXISTS "workouts_started_at_idx"
  ON "workouts" ("started_at" DESC);

CREATE INDEX IF NOT EXISTS "workouts_user_id_ended_at_idx"
  ON "workouts" ("user_id", "ended_at");
