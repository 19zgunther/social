-- Per-user body weight for workout calorie estimates.
-- Review only — apply manually / via your usual SQL path.

CREATE TABLE IF NOT EXISTS "user_workout_profiles" (
  "user_id" UUID NOT NULL,
  "weight" DOUBLE PRECISION NOT NULL,
  "weight_unit" TEXT NOT NULL DEFAULT 'lbs',
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "user_workout_profiles_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "user_workout_profiles_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
