import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import {
  getCatalogExerciseByName,
  isWorkoutExerciseKind,
  normalizeWorkoutExerciseName,
  WORKOUT_EXERCISE_NAME_MAX_LENGTH,
  workoutExerciseNameKey,
} from "@/app/lib/workoutExercises";
import type {
  WorkoutCustomExerciseSaveRequest,
  WorkoutCustomExerciseSaveResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutCustomExerciseSaveRequest;
    const name = normalizeWorkoutExerciseName(body.name ?? "");
    if (!name || name.length > WORKOUT_EXERCISE_NAME_MAX_LENGTH) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_name",
            message: `Enter an exercise name up to ${WORKOUT_EXERCISE_NAME_MAX_LENGTH} characters.`,
          },
        },
        { status: 400 },
      );
    }
    if (!isWorkoutExerciseKind(body.kind)) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_kind",
            message: "Pick bodyweight, weighted, or distance.",
          },
        },
        { status: 400 },
      );
    }

    const catalog = getCatalogExerciseByName(name);
    if (catalog) {
      const payload: WorkoutCustomExerciseSaveResponse = {
        exercise: { id: catalog.id, name: catalog.name, kind: catalog.kind },
      };
      return NextResponse.json(payload, { status: 200 });
    }

    const nameKey = workoutExerciseNameKey(name);
    const existing = await prisma.custom_workout_exercises.findUnique({
      where: { name_key: nameKey },
      select: { id: true, name: true, kind: true },
    });
    if (existing) {
      const kind =
        existing.kind === "bodyweight" || existing.kind === "weighted" || existing.kind === "endurance"
          ? existing.kind
          : body.kind;
      const payload: WorkoutCustomExerciseSaveResponse = {
        exercise: { id: existing.id, name: existing.name, kind },
      };
      return NextResponse.json(payload, { status: 200 });
    }

    const created = await prisma.custom_workout_exercises.create({
      data: {
        created_by: authResult.user_id,
        name,
        name_key: nameKey,
        kind: body.kind,
      },
      select: { id: true, name: true, kind: true },
    });
    const payload: WorkoutCustomExerciseSaveResponse = {
      exercise: {
        id: created.id,
        name: created.name,
        kind: body.kind,
      },
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_custom_exercise_save_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "workout_custom_exercise_save_failed",
          message: "Failed to save custom exercise.",
        },
      },
      { status: 500 },
    );
  }
}
