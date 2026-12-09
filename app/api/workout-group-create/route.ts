import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { sendPushToUsers } from "@/app/lib/push_notifications";
import {
  buildGroupDetail,
  getAcceptedFriendIds,
} from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupCreateRequest,
  WorkoutGroupCreateResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupCreateRequest;
    const name = body.name?.trim();
    if (!name) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "name is required." } },
        { status: 400 },
      );
    }

    const inviteUserIds = Array.from(
      new Set((body.invite_user_ids ?? []).map((id) => id.trim()).filter(Boolean)),
    ).filter((id) => id !== authResult.user_id);

    if (inviteUserIds.length > 0) {
      const friendIds = await getAcceptedFriendIds(authResult.user_id);
      if (inviteUserIds.some((id) => !friendIds.has(id))) {
        return NextResponse.json(
          {
            error: {
              code: "not_friends",
              message: "You can only invite accepted friends.",
            },
          },
          { status: 403 },
        );
      }
    }

    const now = new Date();
    const group = await prisma.workout_groups.create({
      data: {
        name,
        created_by: authResult.user_id,
        created_at: now,
        workout_group_memberships: {
          create: [
            {
              user_id: authResult.user_id,
              invited_by: authResult.user_id,
              invited_at: now,
              accepted: true,
              accepted_at: now,
              wants_to_receive_notifications: true,
            },
            ...inviteUserIds.map((userId) => ({
              user_id: userId,
              invited_by: authResult.user_id,
              invited_at: now,
              accepted: null as boolean | null,
              accepted_at: null as Date | null,
              wants_to_receive_notifications: true,
            })),
          ],
        },
      },
      select: { id: true },
    });

    if (inviteUserIds.length > 0) {
      void sendPushToUsers({
        recipientUserIds: inviteUserIds,
        payload: {
          title: "Workout group invite",
          body: `${authResult.username} invited you to ${name}.`,
          url: "/?tab=workouts",
        },
      }).catch((error) => {
        console.error("workout_group_create_push_failed", error);
      });
    }

    const detail = await buildGroupDetail(group.id, authResult.user_id);
    if (!detail) {
      return NextResponse.json(
        { error: { code: "workout_group_create_failed", message: "Failed to load group." } },
        { status: 500 },
      );
    }
    const payload: WorkoutGroupCreateResponse = { group: detail };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_create_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_create_failed", message: "Failed to create group." } },
      { status: 500 },
    );
  }
}
