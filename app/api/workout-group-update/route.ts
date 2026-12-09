import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupUpdateRequest,
  WorkoutGroupUpdateResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupUpdateRequest;
    const groupId = body.workout_group_id?.trim();
    const name = body.name?.trim();
    if (!groupId || !name) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and name are required.",
          },
        },
        { status: 400 },
      );
    }

    const existing = await prisma.workout_groups.findFirst({
      where: { id: groupId },
      select: { id: true, created_by: true },
    });
    if (!existing) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    if (existing.created_by !== authResult.user_id) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Only the owner can rename the group." } },
        { status: 403 },
      );
    }

    await prisma.workout_groups.update({
      where: { id: groupId },
      data: { name },
    });

    const group = await buildGroupDetail(groupId, authResult.user_id);
    if (!group) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    const payload: WorkoutGroupUpdateResponse = { group };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_update_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_update_failed", message: "Failed to update group." } },
      { status: 500 },
    );
  }
}
