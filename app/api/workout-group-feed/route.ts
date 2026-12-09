import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import {
  listWorkoutsPage,
  loadUsersByIds,
  serializeWorkoutCards,
} from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupFeedRequest,
  WorkoutGroupFeedResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupFeedRequest;
    const groupId = body.workout_group_id?.trim();
    if (!groupId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "workout_group_id is required." } },
        { status: 400 },
      );
    }

    const membership = await prisma.workout_group_memberships.findFirst({
      where: {
        workout_group_id: groupId,
        user_id: authResult.user_id,
        accepted: true,
      },
      select: { id: true },
    });
    if (!membership) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Not an accepted member of this group." } },
        { status: 403 },
      );
    }

    const acceptedMembers = await prisma.workout_group_memberships.findMany({
      where: {
        workout_group_id: groupId,
        accepted: true,
      },
      select: { user_id: true },
    });
    const userIds = acceptedMembers.map((row) => row.user_id);
    const page = await listWorkoutsPage({
      userIds,
      cursor: body.cursor,
      limit: body.limit,
    });
    const usersById = await loadUsersByIds(userIds);
    const items = await serializeWorkoutCards(page.rows, usersById);
    const payload: WorkoutGroupFeedResponse = {
      items,
      next_cursor: page.nextCursor,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_feed_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_feed_failed", message: "Failed to load group feed." } },
      { status: 500 },
    );
  }
}
