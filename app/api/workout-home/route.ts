import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import {
  autoEndStaleWorkoutsForUser,
  buildGroupSummariesForUser,
  buildWorkoutActivityDays,
  buildWorkoutStats,
  listCustomWorkoutExercises,
  listWorkoutsPage,
  loadUserWorkoutProfile,
  loadUsersByIds,
  serializeWorkoutCards,
  WORKOUT_CARD_SELECT,
} from "@/app/lib/workouts/workoutHelpers";
import { loadLatestDailyOverview } from "@/app/lib/workouts/workoutDailyOverview";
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
      select: WORKOUT_CARD_SELECT,
    });

    const usersById = await loadUsersByIds([authResult.user_id]);
    const activeCards = activeRow
      ? await serializeWorkoutCards([activeRow], usersById)
      : [];

    const defaultExercise = WORKOUT_EXERCISES[0]?.id ?? "squats";
    const [stats, activityDays, dailyOverview, workoutProfile, customExercises, myPage, groupBundle] =
      await Promise.all([
        buildWorkoutStats({
          userId: authResult.user_id,
          exerciseId: defaultExercise,
          range: "monthly",
        }),
        buildWorkoutActivityDays(authResult.user_id),
        loadLatestDailyOverview(authResult.user_id),
        loadUserWorkoutProfile(authResult.user_id),
        listCustomWorkoutExercises(),
        listWorkoutsPage({ userIds: [authResult.user_id] }),
        buildGroupSummariesForUser(authResult.user_id),
      ]);
    const myCards = await serializeWorkoutCards(myPage.rows, usersById);

    const payload: WorkoutHomeResponse = {
      active_workout: activeCards[0] ?? null,
      stats,
      activity_days: activityDays,
      daily_overview: dailyOverview,
      workout_profile: workoutProfile,
      custom_exercises: customExercises,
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
