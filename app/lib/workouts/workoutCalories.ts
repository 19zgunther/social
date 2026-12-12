import { getWorkoutExercise } from "@/app/lib/workoutExercises";
import type {
  BodyweightSet,
  EnduranceSet,
  WeightedSet,
  WorkoutActivityData,
  WorkoutSet,
} from "@/app/types/interfaces";

export type WorkoutWeightUnit = "lbs" | "kg";

const RUNNING_METS: Array<{ mph: number; met: number }> = [
  { mph: 5.0, met: 8.0 },
  { mph: 5.2, met: 9.0 },
  { mph: 6.0, met: 10.0 },
  { mph: 6.7, met: 11.0 },
  { mph: 7.0, met: 11.5 },
  { mph: 7.5, met: 12.5 },
  { mph: 8.0, met: 13.5 },
  { mph: 8.6, met: 14.0 },
  { mph: 9.0, met: 15.0 },
  { mph: 10.0, met: 16.0 },
  { mph: 10.9, met: 18.0 },
];

const BIKING_METS: Array<{ mph: number; met: number }> = [
  { mph: 0, met: 4.0 },
  { mph: 10, met: 6.0 },
  { mph: 12, met: 8.0 },
  { mph: 14, met: 10.0 },
  { mph: 16, met: 12.0 },
  { mph: 20, met: 16.0 },
];

const SECONDS_PER_REP = 3;

export function weightToLbs(weight: number, unit: string): number {
  return unit === "kg" ? weight * 2.2 : weight;
}

export function caloriesPerMinute(met: number, weightLbs: number): number {
  return 0.0175 * met * (weightLbs / 2.2);
}

function interpolateMet(
  speedMph: number,
  table: Array<{ mph: number; met: number }>,
): number {
  const first = table[0]!;
  const last = table[table.length - 1]!;
  if (speedMph <= first.mph) {
    return first.met;
  }
  if (speedMph >= last.mph) {
    return last.met;
  }
  for (let index = 1; index < table.length; index += 1) {
    const prev = table[index - 1]!;
    const next = table[index]!;
    if (speedMph <= next.mph) {
      const span = next.mph - prev.mph;
      const t = span === 0 ? 0 : (speedMph - prev.mph) / span;
      return prev.met + (next.met - prev.met) * t;
    }
  }
  return last.met;
}

function enduranceMet(exerciseId: string, mph: number): number {
  if (exerciseId === "biking") {
    return interpolateMet(mph, BIKING_METS);
  }
  return interpolateMet(mph, RUNNING_METS);
}

function restSecondsForReps(reps: number): number {
  if (reps <= 5) {
    return 180;
  }
  if (reps <= 8) {
    return 120;
  }
  if (reps <= 12) {
    return 90;
  }
  return 60;
}

function liftingMet(input: {
  exerciseId: string;
  kind: "bodyweight" | "weighted";
  reps: number;
  loadLbs: number;
  bodyWeightLbs: number;
}): number {
  if (input.kind === "bodyweight") {
    if (input.reps >= 20) {
      return 6.5;
    }
    if (input.reps >= 12) {
      return 4.5;
    }
    return 3.0;
  }
  if (
    input.exerciseId === "squats" ||
    input.exerciseId === "deadlifts" ||
    input.exerciseId === "weighted_lunges"
  ) {
    return input.loadLbs >= input.bodyWeightLbs ? 6.0 : 5.0;
  }
  if (input.exerciseId === "farmer_carries") {
    return 5.0;
  }
  if (input.reps <= 5 || input.loadLbs >= input.bodyWeightLbs * 0.75) {
    return 6.0;
  }
  return 3.5;
}

function estimateEnduranceCalories(
  exerciseId: string,
  sets: WorkoutSet[],
  weightLbs: number,
): number {
  let calories = 0;
  for (const set of sets) {
    if (!("distance_miles" in set) || !("duration_seconds" in set)) {
      continue;
    }
    const endurance = set as EnduranceSet;
    if (endurance.duration_seconds <= 0 || endurance.distance_miles <= 0) {
      continue;
    }
    const hours = endurance.duration_seconds / 3600;
    const mph = endurance.distance_miles / hours;
    const minutes = endurance.duration_seconds / 60;
    calories += caloriesPerMinute(enduranceMet(exerciseId, mph), weightLbs) * minutes;
  }
  return calories;
}

function estimateLiftingCalories(
  exerciseId: string,
  sets: WorkoutSet[],
  weightLbs: number,
): number {
  const exercise = getWorkoutExercise(exerciseId);
  if (!exercise || (exercise.kind !== "bodyweight" && exercise.kind !== "weighted")) {
    return 0;
  }
  let calories = 0;
  sets.forEach((set, index) => {
    const reps =
      exercise.kind === "weighted"
        ? (set as WeightedSet).reps
        : (set as BodyweightSet).reps;
    if (!Number.isFinite(reps) || reps <= 0) {
      return;
    }
    const loadLbs =
      exercise.kind === "weighted" && "weight_lbs" in set
        ? (set as WeightedSet).weight_lbs
        : weightLbs;
    const workSeconds = reps * SECONDS_PER_REP;
    const restSeconds = index < sets.length - 1 ? restSecondsForReps(reps) : 0;
    const minutes = (workSeconds + restSeconds) / 60;
    const met = liftingMet({
      exerciseId,
      kind: exercise.kind === "weighted" ? "weighted" : "bodyweight",
      reps,
      loadLbs,
      bodyWeightLbs: weightLbs,
    });
    calories += caloriesPerMinute(met, weightLbs) * minutes;
  });
  return calories;
}

export function estimateWorkoutCalories(
  activity: WorkoutActivityData,
  weightLbs: number | null,
): number | null {
  if (weightLbs === null || !Number.isFinite(weightLbs) || weightLbs <= 0) {
    return null;
  }
  let total = 0;
  let counted = false;
  for (const [exerciseId, sets] of Object.entries(activity)) {
    const exercise = getWorkoutExercise(exerciseId);
    if (!exercise || sets.length === 0) {
      continue;
    }
    counted = true;
    if (exercise.kind === "endurance") {
      total += estimateEnduranceCalories(exerciseId, sets, weightLbs);
    } else {
      total += estimateLiftingCalories(exerciseId, sets, weightLbs);
    }
  }
  if (!counted) {
    return 0;
  }
  return Math.max(0, Math.round(total));
}
