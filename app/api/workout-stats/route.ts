import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { getWorkoutExercise, WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import {
  autoEndStaleWorkoutsForUser,
  buildWorkoutStats,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutStatsRange, WorkoutStatsRequest } from "@/app/types/interfaces";

const VALID_RANGES = new Set<WorkoutStatsRange>(["weekly", "monthly", "3monthly", "yearly"]);

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);
    const body = (await request.json().catch(() => ({}))) as WorkoutStatsRequest;
    const defaultExercise = WORKOUT_EXERCISES[0]?.id ?? "squats";
    const exerciseId = body.exercise_id?.trim() || defaultExercise;
    if (!getWorkoutExercise(exerciseId)) {
      return NextResponse.json(
        { error: { code: "invalid_exercise", message: "Unknown exercise_id." } },
        { status: 400 },
      );
    }
    const range: WorkoutStatsRange =
      body.range && VALID_RANGES.has(body.range) ? body.range : "monthly";

    const stats = await buildWorkoutStats({
      userId: authResult.user_id,
      exerciseId,
      range,
    });
    return NextResponse.json(stats, { status: 200 });
  } catch (error) {
    console.error("workout_stats_failed", error);
    return NextResponse.json(
      { error: { code: "workout_stats_failed", message: "Failed to load workout stats." } },
      { status: 500 },
    );
  }
}
