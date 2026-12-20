import type {
  BodyweightSet,
  EnduranceSet,
  WeightedSet,
  WorkoutActivityData,
  WorkoutActivityEntry,
  WorkoutSet,
} from "@/app/types/interfaces";

export type WorkoutExerciseKind = "bodyweight" | "weighted" | "endurance";

export type WorkoutExercise = {
  id: string;
  name: string;
  kind: WorkoutExerciseKind;
};

export const WORKOUT_EXERCISE_NAME_MAX_LENGTH = 60;
export const OTHER_WORKOUT_EXERCISE_ID = "__other__";

export const WORKOUT_EXERCISES: readonly WorkoutExercise[] = [
  { id: "chinups", name: "Chinups", kind: "bodyweight" },
  { id: "pushups", name: "Pushups", kind: "bodyweight" },
  { id: "bodyweight_squats", name: "Bodyweight Squats", kind: "bodyweight" },
  { id: "bodyweight_lunges", name: "Bodyweight Lunges", kind: "bodyweight" },
  { id: "squats", name: "Squats", kind: "weighted" },
  { id: "deadlifts", name: "Deadlifts", kind: "weighted" },
  { id: "curls", name: "Curls", kind: "weighted" },
  { id: "overhead_press", name: "Overhead Press", kind: "weighted" },
  { id: "bench_press", name: "Bench Press", kind: "weighted" },
  { id: "inclined_bench_press", name: "Inclined Bench Press", kind: "weighted" },
  { id: "weighted_lunges", name: "Weighted Lunges", kind: "weighted" },
  { id: "farmer_carries", name: "Farmer Carries", kind: "weighted" },
  { id: "running", name: "Running", kind: "endurance" },
  { id: "biking", name: "Biking", kind: "endurance" },
] as const;

const EXERCISE_BY_ID = new Map(WORKOUT_EXERCISES.map((exercise) => [exercise.id, exercise]));
const EXERCISE_BY_NAME = new Map(
  WORKOUT_EXERCISES.map((exercise) => [exercise.name.toLowerCase(), exercise]),
);

export function getWorkoutExercise(id: string): WorkoutExercise | null {
  return EXERCISE_BY_ID.get(id) ?? null;
}

export function getCatalogExerciseByName(name: string): WorkoutExercise | null {
  return EXERCISE_BY_NAME.get(normalizeWorkoutExerciseName(name).toLowerCase()) ?? null;
}

export function listWorkoutExercisesByKind(kind?: WorkoutExerciseKind): WorkoutExercise[] {
  if (!kind) {
    return [...WORKOUT_EXERCISES];
  }
  return WORKOUT_EXERCISES.filter((exercise) => exercise.kind === kind);
}

export function isWorkoutExerciseKind(value: unknown): value is WorkoutExerciseKind {
  return value === "bodyweight" || value === "weighted" || value === "endurance";
}

export function normalizeWorkoutExerciseName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function workoutExerciseNameKey(name: string): string {
  return normalizeWorkoutExerciseName(name).toLowerCase();
}

export function catalogExerciseIdForActivity(
  exerciseId: string,
  name: string,
): string {
  if (getWorkoutExercise(exerciseId)) {
    return exerciseId;
  }
  return getCatalogExerciseByName(name)?.id ?? exerciseId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function normalizeBodyweightSet(raw: unknown): BodyweightSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const reps = asFiniteNumber(raw.reps);
  if (reps === null) {
    return null;
  }
  return { reps };
}

function normalizeWeightedSet(raw: unknown): WeightedSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const weightLbs = asFiniteNumber(raw.weight_lbs);
  const reps = asFiniteNumber(raw.reps);
  if (weightLbs === null || reps === null) {
    return null;
  }
  return { weight_lbs: weightLbs, reps };
}

function normalizeEnduranceSet(raw: unknown): EnduranceSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const durationSeconds = asFiniteNumber(raw.duration_seconds);
  const distanceMiles = asFiniteNumber(raw.distance_miles);
  if (durationSeconds === null || distanceMiles === null) {
    return null;
  }
  return { duration_seconds: durationSeconds, distance_miles: distanceMiles };
}

function parseSetsForKind(kind: WorkoutExerciseKind, setsRaw: unknown): WorkoutSet[] {
  if (!Array.isArray(setsRaw)) {
    return [];
  }
  const sets: WorkoutSet[] = [];
  for (const setRaw of setsRaw) {
    if (kind === "bodyweight") {
      const set = normalizeBodyweightSet(setRaw);
      if (set) {
        sets.push(set);
      }
    } else if (kind === "weighted") {
      const set = normalizeWeightedSet(setRaw);
      if (set) {
        sets.push(set);
      }
    } else {
      const set = normalizeEnduranceSet(setRaw);
      if (set) {
        sets.push(set);
      }
    }
  }
  return sets;
}

function parseActivityEntry(key: string, raw: unknown): WorkoutActivityEntry | null {
  const catalog = getWorkoutExercise(key);
  if (Array.isArray(raw)) {
    if (!catalog) {
      return null;
    }
    return {
      name: catalog.name,
      kind: catalog.kind,
      sets: parseSetsForKind(catalog.kind, raw),
    };
  }
  if (!isRecord(raw)) {
    return null;
  }
  const nameSource = typeof raw.name === "string" ? raw.name : catalog?.name ?? "";
  const name = normalizeWorkoutExerciseName(nameSource);
  if (!name || name.length > WORKOUT_EXERCISE_NAME_MAX_LENGTH) {
    return null;
  }
  const kind = isWorkoutExerciseKind(raw.kind) ? raw.kind : catalog?.kind ?? null;
  if (!kind) {
    return null;
  }
  return {
    name: catalog?.name ?? name,
    kind: catalog?.kind ?? kind,
    sets: parseSetsForKind(catalog?.kind ?? kind, raw.sets),
  };
}

export function parseWorkoutActivityData(raw: unknown): WorkoutActivityData {
  if (!isRecord(raw)) {
    return {};
  }
  const result: WorkoutActivityData = {};
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!key || result[key]) {
      continue;
    }
    const entry = parseActivityEntry(key, value);
    if (!entry) {
      continue;
    }
    result[key] = entry;
  }
  return result;
}

export function activityDataToStorage(
  activity: WorkoutActivityData,
): Record<string, WorkoutSet[] | WorkoutActivityEntry> {
  const stored: Record<string, WorkoutSet[] | WorkoutActivityEntry> = {};
  for (const [exerciseId, entry] of Object.entries(activity)) {
    if (getWorkoutExercise(exerciseId)) {
      stored[exerciseId] = entry.sets;
    } else {
      stored[exerciseId] = {
        name: entry.name,
        kind: entry.kind,
        sets: entry.sets,
      };
    }
  }
  return stored;
}
