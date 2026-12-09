"use client";

import { CollagePromptButton } from "@/app/ui-components";

const START_WORKOUT_COLLAGE_KEYS = [
  "stockPhoto1",
  "stockPhoto3",
  "stockPhoto5",
  "stockPhoto7",
  "stockPhoto9",
  "stockPhoto11",
  "stockPhoto13",
  "stockPhoto2",
] as const;

const START_WORKOUT_PROMPTS = [
  "leg day",
  "push day",
  "pull day",
  "PR attempt",
  "quick pump",
  "long run",
  "bike ride",
  "getting big",
] as const;

type StartWorkoutButtonProps = {
  onClick: () => void;
  disabled?: boolean;
};

export default function StartWorkoutButton({ onClick, disabled = false }: StartWorkoutButtonProps) {
  return (
    <div className={disabled ? "pointer-events-none opacity-60" : undefined}>
      <CollagePromptButton
        onClick={onClick}
        ariaLabel="Start workout"
        promptPrefix="Time for"
        prompts={[...START_WORKOUT_PROMPTS]}
        imageSrcs={START_WORKOUT_COLLAGE_KEYS.map(
          (key) => `/api/default-workout-images/${encodeURIComponent(key)}`,
        )}
      />
    </div>
  );
}
