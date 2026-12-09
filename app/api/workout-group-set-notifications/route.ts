import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupSetNotificationsRequest,
  WorkoutGroupSetNotificationsResponse,
  WorkoutNotificationPreference,
} from "@/app/types/interfaces";

const VALID_PREFERENCES = new Set<WorkoutNotificationPreference>(["off", "few", "all"]);

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupSetNotificationsRequest;
    const groupId = body.workout_group_id?.trim();
    const preference = body.notification_preference;
    if (!groupId || !preference || !VALID_PREFERENCES.has(preference)) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and notification_preference (off|few|all) are required.",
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
        notification_preference: preference,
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
