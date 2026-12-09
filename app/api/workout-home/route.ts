import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import {
  autoEndStaleWorkoutsForUser,
  buildGroupSummariesForUser,
  buildWorkoutStats,
  listWorkoutsPage,
  loadUsersByIds,
  serializeWorkoutCards,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutHomeResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);

    const activeRow = await prisma.workouts.findFirst({
      where: {
        user_id: authResult.user_id,
        ended_at: null,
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
    const activeCards = activeRow
      ? await serializeWorkoutCards([activeRow], usersById)
      : [];

    const defaultExercise = WORKOUT_EXERCISES[0]?.id ?? "squats";
    const [stats, myPage, groupBundle] = await Promise.all([
      buildWorkoutStats({
        userId: authResult.user_id,
        exerciseId: defaultExercise,
        range: "monthly",
      }),
      listWorkoutsPage({ userIds: [authResult.user_id] }),
      buildGroupSummariesForUser(authResult.user_id),
    ]);
    const myCards = await serializeWorkoutCards(myPage.rows, usersById);

    const payload: WorkoutHomeResponse = {
      active_workout: activeCards[0] ?? null,
      stats,
      my_workouts: {
        items: myCards,
        next_cursor: myPage.nextCursor,
      },
      groups: [...groupBundle.pending_invites, ...groupBundle.groups],
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_home_failed", error);
    return NextResponse.json(
      { error: { code: "workout_home_failed", message: "Failed to load workouts home." } },
      { status: 500 },
    );
  }
}
