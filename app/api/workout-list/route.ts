import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import {
  autoEndStaleWorkoutsForUser,
  listWorkoutsPage,
  loadUsersByIds,
  serializeWorkoutCards,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutListRequest, WorkoutListResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);
    const body = (await request.json().catch(() => ({}))) as WorkoutListRequest;
    const userId = body.user_id?.trim() || authResult.user_id;
    if (userId !== authResult.user_id) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Can only list your own workouts here." } },
        { status: 403 },
      );
    }

    const page = await listWorkoutsPage({
      userIds: [userId],
      cursor: body.cursor,
      limit: body.limit,
    });
    const usersById = await loadUsersByIds([userId]);
    const items = await serializeWorkoutCards(page.rows, usersById);
    const payload: WorkoutListResponse = {
      items,
      next_cursor: page.nextCursor,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_list_failed", error);
    return NextResponse.json(
      { error: { code: "workout_list_failed", message: "Failed to list workouts." } },
      { status: 500 },
    );
  }
}
