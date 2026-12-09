export type WorkoutExerciseKind = "bodyweight" | "weighted" | "endurance";

export type WorkoutExercise = {
  id: string;
  name: string;
  kind: WorkoutExerciseKind;
};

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

export function getWorkoutExercise(id: string): WorkoutExercise | null {
  return EXERCISE_BY_ID.get(id) ?? null;
}

export function listWorkoutExercisesByKind(kind?: WorkoutExerciseKind): WorkoutExercise[] {
  if (!kind) {
    return [...WORKOUT_EXERCISES];
  }
  return WORKOUT_EXERCISES.filter((exercise) => exercise.kind === kind);
}
