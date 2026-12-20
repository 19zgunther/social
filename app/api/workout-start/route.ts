import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import {
  autoEndStaleWorkoutsForUser,
  loadUsersByIds,
  serializeWorkoutCards,
  WORKOUT_CARD_SELECT,
} from "@/app/lib/workouts/workoutHelpers";
// import { notifyGroupsWorkoutStarted } from "@/app/lib/workouts/workoutNotify";
import type { WorkoutStartResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);

    const existingOpen = await prisma.workouts.findFirst({
      where: {
        user_id: authResult.user_id,
        ended_at: null,
      },
      select: { id: true },
    });
    if (existingOpen) {
      return NextResponse.json(
        {
          error: {
            code: "workout_already_active",
            message: "End your current workout before starting another.",
          },
        },
        { status: 409 },
      );
    }

    const now = new Date();
    const created = await prisma.workouts.create({
      data: {
        user_id: authResult.user_id,
        started_at: now,
        activity_updated_at: now,
        activity_data: {},
      },
      select: WORKOUT_CARD_SELECT,
    });

    const usersById = await loadUsersByIds([authResult.user_id]);
    const [workout] = await serializeWorkoutCards([created], usersById);

    // Temporarily disabled: only send workout notifications at end for now.
    // void notifyGroupsWorkoutStarted({
    //   actorUserId: authResult.user_id,
    //   username: authResult.username,
    // }).catch((error) => {
    //   console.error("workout_start_notify_failed", error);
    // });

    const payload: WorkoutStartResponse = { workout };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_start_failed", error);
    return NextResponse.json(
      { error: { code: "workout_start_failed", message: "Failed to start workout." } },
      { status: 500 },
    );
  }
}
