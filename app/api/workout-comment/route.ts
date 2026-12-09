import { NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { sendPushToUsers } from "@/app/lib/push_notifications";
import { isEmojiOnlyText, sanitizeNotificationText } from "@/app/lib/notification_text";
import {
  canViewerAccessWorkout,
  parseWorkoutCommentsData,
} from "@/app/lib/workouts/workoutHelpers";
import type { PostCommentNode, WorkoutCommentsData } from "@/app/types/interfaces";

type WorkoutCommentBody = {
  workout_id?: string;
  parent_path?: string[];
  message?: string;
  comment_path?: string[];
};

type CommentFailure = {
  status: 400 | 403 | 404;
  error: { code: string; message: string };
};

class CommentFailureError extends Error {
  readonly failure: CommentFailure;

  constructor(failure: CommentFailure) {
    super(failure.error.message);
    this.name = "CommentFailureError";
    this.failure = failure;
  }
}

const cloneCommentTree = (
  comments: Record<string, PostCommentNode>,
): Record<string, PostCommentNode> => {
  const cloned: Record<string, PostCommentNode> = {};
  for (const [key, comment] of Object.entries(comments)) {
    cloned[key] = {
      username: comment.username,
      user_id: comment.user_id,
      text: comment.text,
      replies: cloneCommentTree(comment.replies ?? {}),
      ...(comment.deleted ? { deleted: true } : {}),
    };
  }
  return cloned;
};

const createCommentKey = (existingMap: Record<string, PostCommentNode>): string => {
  const base = new Date().toISOString();
  if (!existingMap[base]) {
    return base;
  }
  let suffix = 1;
  while (existingMap[`${base}-${suffix}`]) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
};

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    console.error("workout_comment_auth_failed", authResult.error);
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutCommentBody;
    const workoutId = body.workout_id?.trim();
    const message = body.message?.trim();
    const parentPath = Array.isArray(body.parent_path) ? body.parent_path : [];
    if (!workoutId || !message) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "workout_id and message are required." } },
        { status: 400 },
      );
    }
    if (parentPath.length > 0) {
      return NextResponse.json(
        {
          error: {
            code: "replies_not_supported",
            message: "Workout reactions do not support nested replies yet.",
          },
        },
        { status: 400 },
      );
    }
    if (!isEmojiOnlyText(message)) {
      return NextResponse.json(
        {
          error: {
            code: "emoji_only",
            message: "Only emoji reactions are supported on workouts right now.",
          },
        },
        { status: 400 },
      );
    }

    const workoutMeta = await prisma.workouts.findFirst({
      where: { id: workoutId },
      select: { id: true, user_id: true },
    });
    if (!workoutMeta) {
      return NextResponse.json(
        { error: { code: "workout_not_found", message: "Workout not found." } },
        { status: 404 },
      );
    }

    const allowed = await canViewerAccessWorkout({
      viewerUserId: authResult.user_id,
      workoutUserId: workoutMeta.user_id,
    });
    if (!allowed) {
      return NextResponse.json(
        { error: { code: "not_allowed", message: "You cannot react to this workout." } },
        { status: 403 },
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          user_id: string;
          comments_data: Prisma.JsonValue | null;
        }>
      >`
        SELECT id, user_id, comments_data
        FROM workouts
        WHERE id = ${workoutId}::uuid
        FOR UPDATE
      `;
      const workout = lockedRows[0];
      if (!workout) {
        throw new CommentFailureError({
          status: 404,
          error: { code: "workout_not_found", message: "Workout not found." },
        });
      }

      const dataObject = parseWorkoutCommentsData(workout.comments_data);
      const comments = cloneCommentTree(dataObject.comments ?? {});
      const newCommentKey = createCommentKey(comments);
      comments[newCommentKey] = {
        username: authResult.username,
        user_id: authResult.user_id,
        text: message,
        replies: {},
      };

      const nextData: WorkoutCommentsData = {
        ...dataObject,
        comments,
      };

      const updatedWorkout = await tx.workouts.update({
        where: { id: workout.id },
        data: {
          comments_data: nextData as Prisma.InputJsonValue,
        },
        select: {
          comments_data: true,
          user_id: true,
        },
      });

      return updatedWorkout;
    });

    if (updated.user_id !== authResult.user_id) {
      const sanitizedMessage = sanitizeNotificationText(message);
      const previewSource = sanitizedMessage || "Reacted";
      const previewText =
        previewSource.length > 80 ? `${previewSource.slice(0, 77)}...` : previewSource;
      sendPushToUsers({
        recipientUserIds: [updated.user_id],
        payload: {
          title: "New reaction",
          body: `${authResult.username} reacted to your workout: ${previewText}`,
          url: "/?tab=workouts",
        },
      }).catch((error) => {
        console.error("workout_comment_push_dispatch_failed", error);
      });
    }

    const commentsData = parseWorkoutCommentsData(updated.comments_data);
    return NextResponse.json({ comments_data: commentsData }, { status: 200 });
  } catch (error) {
    if (error instanceof CommentFailureError) {
      return NextResponse.json({ error: error.failure.error }, { status: error.failure.status });
    }
    console.error("workout_comment_failed", error);
    return NextResponse.json(
      { error: { code: "workout_comment_failed", message: "Failed to add reaction." } },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    console.error("workout_comment_delete_auth_failed", authResult.error);
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutCommentBody;
    const workoutId = body.workout_id?.trim();
    const commentPath = Array.isArray(body.comment_path) ? body.comment_path : [];
    if (!workoutId || commentPath.length === 0) {
      return NextResponse.json(
        {
          error: { code: "invalid_request", message: "workout_id and comment_path are required." },
        },
        { status: 400 },
      );
    }

    const workoutMeta = await prisma.workouts.findFirst({
      where: { id: workoutId },
      select: { id: true, user_id: true },
    });
    if (!workoutMeta) {
      return NextResponse.json(
        { error: { code: "workout_not_found", message: "Workout not found." } },
        { status: 404 },
      );
    }

    const allowed = await canViewerAccessWorkout({
      viewerUserId: authResult.user_id,
      workoutUserId: workoutMeta.user_id,
    });
    if (!allowed) {
      return NextResponse.json(
        { error: { code: "not_allowed", message: "You cannot delete reactions on this workout." } },
        { status: 403 },
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          user_id: string;
          comments_data: Prisma.JsonValue | null;
        }>
      >`
        SELECT id, user_id, comments_data
        FROM workouts
        WHERE id = ${workoutId}::uuid
        FOR UPDATE
      `;
      const workout = lockedRows[0];
      if (!workout) {
        throw new CommentFailureError({
          status: 404,
          error: { code: "workout_not_found", message: "Workout not found." },
        });
      }

      const dataObject = parseWorkoutCommentsData(workout.comments_data);
      const comments = cloneCommentTree(dataObject.comments ?? {});
      let targetMap = comments;

      for (const pathKey of commentPath.slice(0, -1)) {
        const targetComment = targetMap[pathKey];
        if (!targetComment) {
          throw new CommentFailureError({
            status: 400,
            error: { code: "invalid_comment_path", message: "Comment path is invalid." },
          });
        }
        targetComment.replies = targetComment.replies ?? {};
        targetMap = targetComment.replies;
      }

      const targetKey = commentPath[commentPath.length - 1];
      const targetComment = targetMap[targetKey];
      if (!targetComment) {
        throw new CommentFailureError({
          status: 400,
          error: { code: "invalid_comment_path", message: "Comment path is invalid." },
        });
      }

      if (targetComment.user_id !== authResult.user_id) {
        throw new CommentFailureError({
          status: 403,
          error: { code: "not_allowed", message: "You can only delete your own reactions." },
        });
      }

      const preservedReplies = targetComment.replies ?? {};
      const hasReplies = Object.keys(preservedReplies).length > 0;
      if (hasReplies) {
        targetMap[targetKey] = {
          username: "",
          user_id: "",
          text: "Comment Deleted",
          replies: preservedReplies,
          deleted: true,
        };
      } else {
        delete targetMap[targetKey];
      }

      const nextData: WorkoutCommentsData = {
        ...dataObject,
        comments,
      };

      return tx.workouts.update({
        where: { id: workout.id },
        data: {
          comments_data: nextData as Prisma.InputJsonValue,
        },
        select: {
          comments_data: true,
        },
      });
    });

    const commentsData = parseWorkoutCommentsData(updated.comments_data);
    return NextResponse.json({ comments_data: commentsData }, { status: 200 });
  } catch (error) {
    if (error instanceof CommentFailureError) {
      return NextResponse.json({ error: error.failure.error }, { status: error.failure.status });
    }
    console.error("workout_comment_delete_failed", error);
    return NextResponse.json(
      { error: { code: "workout_comment_delete_failed", message: "Failed to delete reaction." } },
      { status: 500 },
    );
  }
}
