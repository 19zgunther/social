import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupRemoveMemberRequest,
  WorkoutGroupRemoveMemberResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupRemoveMemberRequest;
    const groupId = body.workout_group_id?.trim();
    const userId = body.user_id?.trim();
    if (!groupId || !userId) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and user_id are required.",
          },
        },
        { status: 400 },
      );
    }

    const group = await prisma.workout_groups.findFirst({
      where: { id: groupId },
      select: { id: true, created_by: true },
    });
    if (!group) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }

    const isOwner = group.created_by === authResult.user_id;
    const isSelfLeave = userId === authResult.user_id;
    if (!isOwner && !isSelfLeave) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "Only the owner can remove other members." } },
        { status: 403 },
      );
    }
    if (userId === group.created_by) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "Owner cannot be removed." } },
        { status: 400 },
      );
    }

    await prisma.workout_group_memberships.deleteMany({
      where: {
        workout_group_id: groupId,
        user_id: userId,
      },
    });

    if (isSelfLeave) {
      const payload: WorkoutGroupRemoveMemberResponse = { group: null, left: true };
      return NextResponse.json(payload, { status: 200 });
    }

    const detail = await buildGroupDetail(groupId, authResult.user_id);
    if (!detail) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    const payload: WorkoutGroupRemoveMemberResponse = { group: detail };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_remove_member_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "workout_group_remove_member_failed",
          message: "Failed to remove member.",
        },
      },
      { status: 500 },
    );
  }
}
