import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import {
  activityDataToJson,
  autoEndStaleWorkoutsForUser,
  loadUsersByIds,
  parseWorkoutActivityData,
  serializeWorkoutCards,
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
      activity_updated_at?: Date;
    } = {};

    if (body.activity_data !== undefined) {
      data.activity_data = activityDataToJson(parseWorkoutActivityData(body.activity_data));
      data.activity_updated_at = new Date();
    }
    if (body.photo_id !== undefined) {
      data.photo_id = body.photo_id;
      data.activity_updated_at = new Date();
    }
    if (typeof body.title === "string" || body.title === null) {
      data.title = body.title;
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
      select: {
        id: true,
        user_id: true,
        started_at: true,
        ended_at: true,
        title: true,
        activity_data: true,
        photo_id: true,
        activity_updated_at: true,
      },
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
