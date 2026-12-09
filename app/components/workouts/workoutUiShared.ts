import type { WorkoutActivityData, WorkoutCard } from "@/app/types/interfaces";
import { getWorkoutExercise } from "@/app/lib/workoutExercises";

export const postWithAuth = async (path: string, body: unknown): Promise<Response> =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? "Request failed.";
  } catch {
    return "Request failed.";
  }
};

export function workoutOverviewText(activity: WorkoutActivityData): string {
  const exerciseIds = Object.keys(activity);
  let setCount = 0;
  let lifted = 0;
  let miles = 0;
  for (const exerciseId of exerciseIds) {
    const exercise = getWorkoutExercise(exerciseId);
    const sets = activity[exerciseId] ?? [];
    setCount += sets.length;
    for (const set of sets) {
      if (exercise?.kind === "weighted" && "weight_lbs" in set && "reps" in set) {
        lifted += set.weight_lbs * set.reps;
      }
      if (exercise?.kind === "endurance" && "distance_miles" in set) {
        miles += set.distance_miles;
      }
    }
  }
  const parts: string[] = [];
  if (exerciseIds.length > 0) {
    parts.push(`${exerciseIds.length} exercise${exerciseIds.length === 1 ? "" : "s"}`);
  }
  if (setCount > 0) {
    parts.push(`${setCount} set${setCount === 1 ? "" : "s"}`);
  }
  if (lifted > 0) {
    parts.push(`${Math.round(lifted)} lbs`);
  }
  if (miles > 0) {
    parts.push(`${miles.toFixed(1)} mi`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No exercises yet";
}

export function formatWorkoutWhen(card: WorkoutCard): string {
  const started = new Date(card.started_at);
  if (Number.isNaN(started.getTime())) {
    return "";
  }
  const dateLabel = started.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const timeLabel = started.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (card.is_active) {
    return `Active · ${dateLabel} ${timeLabel}`;
  }
  return `${dateLabel} · ${timeLabel}`;
}
