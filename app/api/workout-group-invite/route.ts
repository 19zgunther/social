import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { sendPushToUsers } from "@/app/lib/push_notifications";
import {
  buildGroupDetail,
  getAcceptedFriendIds,
} from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupInviteRequest,
  WorkoutGroupInviteResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupInviteRequest;
    const groupId = body.workout_group_id?.trim();
    const userIds = Array.from(
      new Set((body.user_ids ?? []).map((id) => id.trim()).filter(Boolean)),
    ).filter((id) => id !== authResult.user_id);

    if (!groupId || userIds.length === 0) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and user_ids are required.",
          },
        },
        { status: 400 },
      );
    }

    const membership = await prisma.workout_group_memberships.findFirst({
      where: {
        workout_group_id: groupId,
        user_id: authResult.user_id,
        accepted: true,
      },
      select: {
        id: true,
        workout_groups: { select: { name: true } },
      },
    });
    if (!membership) {
      return NextResponse.json(
        { error: { code: "forbidden", message: "You must be an accepted member to invite." } },
        { status: 403 },
      );
    }

    const friendIds = await getAcceptedFriendIds(authResult.user_id);
    if (userIds.some((id) => !friendIds.has(id))) {
      return NextResponse.json(
        { error: { code: "not_friends", message: "You can only invite accepted friends." } },
        { status: 403 },
      );
    }

    const existing = await prisma.workout_group_memberships.findMany({
      where: {
        workout_group_id: groupId,
        user_id: { in: userIds },
      },
      select: { user_id: true },
    });
    const existingIds = new Set(existing.map((row) => row.user_id));
    const toInvite = userIds.filter((id) => !existingIds.has(id));
    const now = new Date();
    if (toInvite.length > 0) {
      await prisma.workout_group_memberships.createMany({
        data: toInvite.map((userId) => ({
          workout_group_id: groupId,
          user_id: userId,
          invited_by: authResult.user_id,
          invited_at: now,
          accepted: null,
          accepted_at: null,
          wants_to_receive_notifications: true,
        })),
      });

      void sendPushToUsers({
        recipientUserIds: toInvite,
        payload: {
          title: "Workout group invite",
          body: `${authResult.username} invited you to ${membership.workout_groups.name}.`,
          url: "/?tab=workouts",
        },
      }).catch((error) => {
        console.error("workout_group_invite_push_failed", error);
      });
    }

    const group = await buildGroupDetail(groupId, authResult.user_id);
    if (!group) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    const payload: WorkoutGroupInviteResponse = { group };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_invite_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_invite_failed", message: "Failed to invite members." } },
      { status: 500 },
    );
  }
}
