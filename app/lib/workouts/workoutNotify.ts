import { prisma } from "@/app/lib/prisma";
import { sendPushToUsers } from "@/app/lib/push_notifications";
import {
  generateWorkoutEndNotification,
  generateWorkoutStartNotification,
} from "@/app/lib/workouts/workoutLlm";
import type { WorkoutActivityData } from "@/app/types/interfaces";

async function loadNotifiableGroupMemberIds(actorUserId: string): Promise<string[]> {
  const actorMemberships = await prisma.workout_group_memberships.findMany({
    where: {
      user_id: actorUserId,
      accepted: true,
    },
    select: { workout_group_id: true },
  });
  const groupIds = actorMemberships.map((row) => row.workout_group_id);
  if (groupIds.length === 0) {
    return [];
  }

  const recipients = await prisma.workout_group_memberships.findMany({
    where: {
      workout_group_id: { in: groupIds },
      accepted: true,
      user_id: { not: actorUserId },
      OR: [
        { wants_to_receive_notifications: true },
        // Prisma can't express "null means true" easily; column is non-null default true.
      ],
    },
    select: {
      user_id: true,
      wants_to_receive_notifications: true,
    },
  });

  const ids = new Set<string>();
  for (const row of recipients) {
    if (row.wants_to_receive_notifications !== false) {
      ids.add(row.user_id);
    }
  }
  return [...ids];
}

export async function notifyGroupsWorkoutStarted(input: {
  actorUserId: string;
  username: string;
}): Promise<void> {
  const recipientIds = await loadNotifiableGroupMemberIds(input.actorUserId);
  if (recipientIds.length === 0) {
    return;
  }

  await Promise.all(
    recipientIds.map(async (recipientUserId) => {
      const body = await generateWorkoutStartNotification({
        username: input.username,
        actorUserId: input.actorUserId,
        recipientUserId,
      });
      try {
        await sendPushToUsers({
          recipientUserIds: [recipientUserId],
          payload: {
            title: "Workout started",
            body,
            url: "/?tab=workouts",
          },
        });
      } catch (error) {
        console.error("workout_start_push_failed", recipientUserId, error);
      }
    }),
  );
}

export async function notifyGroupsWorkoutEnded(input: {
  actorUserId: string;
  username: string;
  activity: WorkoutActivityData;
}): Promise<void> {
  const recipientIds = await loadNotifiableGroupMemberIds(input.actorUserId);
  console.log("workout_end_notify_recipients", {
    actorUserId: input.actorUserId,
    username: input.username,
    recipientCount: recipientIds.length,
    recipientIds,
  });
  if (recipientIds.length === 0) {
    return;
  }

  await Promise.all(
    recipientIds.map(async (recipientUserId) => {
      const body = await generateWorkoutEndNotification({
        username: input.username,
        actorUserId: input.actorUserId,
        recipientUserId,
        activity: input.activity,
      });
      const payload = {
        title: "Workout finished",
        body,
        url: "/?tab=workouts",
      };
      console.log("workout_end_push_sending", {
        actorUserId: input.actorUserId,
        recipientUserId,
        payload,
      });
      try {
        await sendPushToUsers({
          recipientUserIds: [recipientUserId],
          payload,
        });
        console.log("workout_end_push_sent", {
          actorUserId: input.actorUserId,
          recipientUserId,
          payload,
        });
      } catch (error) {
        console.error("workout_end_push_failed", recipientUserId, error);
      }
    }),
  );
}
