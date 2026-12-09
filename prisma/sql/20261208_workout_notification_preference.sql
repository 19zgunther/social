-- Replace boolean wants_to_receive_notifications with off/few/all preference.
-- Review only — apply manually / via your usual SQL path.

ALTER TABLE "workout_group_memberships"
  ADD COLUMN IF NOT EXISTS "notification_preference" TEXT NOT NULL DEFAULT 'all';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'workout_group_memberships'
      AND column_name = 'wants_to_receive_notifications'
  ) THEN
    UPDATE "workout_group_memberships"
    SET "notification_preference" = CASE
      WHEN "wants_to_receive_notifications" = false THEN 'off'
      ELSE 'all'
    END;

    ALTER TABLE "workout_group_memberships"
      DROP COLUMN "wants_to_receive_notifications";
  END IF;
END $$;
