import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupSetNotificationsRequest,
  WorkoutGroupSetNotificationsResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupSetNotificationsRequest;
    const groupId = body.workout_group_id?.trim();
    if (!groupId || typeof body.wants_to_receive_notifications !== "boolean") {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and wants_to_receive_notifications are required.",
          },
        },
        { status: 400 },
      );
    }

    const membership = await prisma.workout_group_memberships.findFirst({
      where: {
        workout_group_id: groupId,
        user_id: authResult.user_id,
      },
      select: { id: true },
    });
    if (!membership) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Membership not found." } },
        { status: 404 },
      );
    }

    await prisma.workout_group_memberships.update({
      where: { id: membership.id },
      data: {
        wants_to_receive_notifications: body.wants_to_receive_notifications,
      },
    });

    const group = await buildGroupDetail(groupId, authResult.user_id);
    if (!group) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    const payload: WorkoutGroupSetNotificationsResponse = { group };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_set_notifications_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "workout_group_set_notifications_failed",
          message: "Failed to update notification preference.",
        },
      },
      { status: 500 },
    );
  }
}
