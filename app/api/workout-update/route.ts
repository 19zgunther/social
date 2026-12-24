import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { mainBucketUserObjectExists } from "@/app/api/server_file_storage_utils";
import { prisma } from "@/app/lib/prisma";
import {
  normalizeWorkoutTitle,
  parseWorkoutSessionType,
} from "@/app/lib/workoutExercises";
import {
  activityDataToJson,
  autoEndStaleWorkoutsForUser,
  loadUsersByIds,
  parseWorkoutActivityData,
  serializeWorkoutCards,
  WORKOUT_CARD_SELECT,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutUpdateRequest, WorkoutUpdateResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);
    const body = (await request.json()) as WorkoutUpdateRequest;
    const workoutId = body.workout_id?.trim();
    if (!workoutId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "workout_id is required." } },
        { status: 400 },
      );
    }

    const existing = await prisma.workouts.findFirst({
      where: {
        id: workoutId,
        user_id: authResult.user_id,
      },
      select: { id: true, ended_at: true },
    });
    if (!existing) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Workout not found." } },
        { status: 404 },
      );
    }

    const data: {
      activity_data?: ReturnType<typeof activityDataToJson>;
      photo_id?: string | null;
      started_at?: Date;
      ended_at?: Date | null;
      title?: string | null;
      session_type?: string | null;
      activity_updated_at?: Date;
    } = {};

    if (body.activity_data !== undefined) {
      data.activity_data = activityDataToJson(parseWorkoutActivityData(body.activity_data));
      data.activity_updated_at = new Date();
    }
    if (body.photo_id !== undefined) {
      if (body.photo_id) {
        const exists = await mainBucketUserObjectExists({
          userId: authResult.user_id,
          imageId: body.photo_id,
        });
        if (!exists) {
          return NextResponse.json(
            { error: { code: "invalid_photo", message: "Photo upload was not found." } },
            { status: 400 },
          );
        }
      }
      data.photo_id = body.photo_id;
      data.activity_updated_at = new Date();
    }
    if (typeof body.title === "string" || body.title === null) {
      data.title = normalizeWorkoutTitle(body.title);
    }
    if (body.session_type !== undefined) {
      if (body.session_type === null) {
        data.session_type = null;
      } else {
        const sessionType = parseWorkoutSessionType(body.session_type);
        if (!sessionType) {
          return NextResponse.json(
            { error: { code: "invalid_session_type", message: "Pick a valid workout type." } },
            { status: 400 },
          );
        }
        data.session_type = sessionType;
      }
    }
    if (body.started_at) {
      const parsed = new Date(body.started_at);
      if (!Number.isNaN(parsed.getTime())) {
        data.started_at = parsed;
      }
    }
    if (body.ended_at !== undefined) {
      if (body.ended_at === null) {
        data.ended_at = null;
      } else {
        const parsed = new Date(body.ended_at);
        if (!Number.isNaN(parsed.getTime())) {
          data.ended_at = parsed;
        }
      }
    }

    const updated = await prisma.workouts.update({
      where: { id: existing.id },
      data,
      select: WORKOUT_CARD_SELECT,
    });

    const usersById = await loadUsersByIds([authResult.user_id]);
    const [workout] = await serializeWorkoutCards([updated], usersById);
    const payload: WorkoutUpdateResponse = { workout };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_update_failed", error);
    return NextResponse.json(
      { error: { code: "workout_update_failed", message: "Failed to update workout." } },
      { status: 500 },
    );
  }
}
