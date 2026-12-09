import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { generateWorkoutTitle } from "@/app/lib/workouts/workoutLlm";
import {
  autoEndStaleWorkoutsForUser,
  loadUsersByIds,
  parseWorkoutActivityData,
  serializeWorkoutCards,
} from "@/app/lib/workouts/workoutHelpers";
import { notifyGroupsWorkoutEnded } from "@/app/lib/workouts/workoutNotify";
import type { WorkoutEndRequest, WorkoutEndResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);
    const body = (await request.json()) as WorkoutEndRequest;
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
    if (!existing) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Workout not found." } },
        { status: 404 },
      );
    }
    if (existing.ended_at) {
      const usersById = await loadUsersByIds([authResult.user_id]);
      const [workout] = await serializeWorkoutCards([existing], usersById);
      const payload: WorkoutEndResponse = { workout };
      return NextResponse.json(payload, { status: 200 });
    }

    let startedAt = existing.started_at;
    if (body.started_at) {
      const parsed = new Date(body.started_at);
      if (!Number.isNaN(parsed.getTime())) {
        startedAt = parsed;
      }
    }
    let endedAt = new Date();
    if (body.ended_at) {
      const parsed = new Date(body.ended_at);
      if (!Number.isNaN(parsed.getTime())) {
        endedAt = parsed;
      }
    }
    if (endedAt.getTime() < startedAt.getTime()) {
      endedAt = startedAt;
    }

    const activity = parseWorkoutActivityData(existing.activity_data);
    const title = await generateWorkoutTitle({
      username: authResult.username,
      actorUserId: authResult.user_id,
      activity,
    });

    const updated = await prisma.workouts.update({
      where: { id: existing.id },
      data: {
        started_at: startedAt,
        ended_at: endedAt,
        title,
      },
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

    void notifyGroupsWorkoutEnded({
      actorUserId: authResult.user_id,
      username: authResult.username,
      activity,
    }).catch((error) => {
      console.error("workout_end_notify_failed", error);
    });

    const payload: WorkoutEndResponse = { workout };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_end_failed", error);
    return NextResponse.json(
      { error: { code: "workout_end_failed", message: "Failed to end workout." } },
      { status: 500 },
    );
  }
}
