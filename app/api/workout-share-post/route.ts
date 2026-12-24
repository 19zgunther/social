import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { createPostForUser } from "@/app/lib/createPostForUser";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import {
  autoEndStaleWorkoutsForUser,
  parseWorkoutActivityData,
  workoutOverviewText,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutSharePostRequest, WorkoutSharePostResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    await autoEndStaleWorkoutsForUser(authResult.user_id);
    const body = (await request.json()) as WorkoutSharePostRequest;
    const workoutId = body.workout_id?.trim();
    if (!workoutId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "workout_id is required." } },
        { status: 400 },
      );
    }

    const workout = await prisma.workouts.findFirst({
      where: {
        id: workoutId,
        user_id: authResult.user_id,
      },
      select: {
        id: true,
        title: true,
        session_type: true,
        photo_id: true,
        activity_data: true,
      },
    });
    if (!workout) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Workout not found." } },
        { status: 404 },
      );
    }
    if (!workout.photo_id) {
      return NextResponse.json(
        {
          error: {
            code: "photo_required",
            message: "Add a photo before posting this workout.",
          },
        },
        { status: 400 },
      );
    }

    const overview = workoutOverviewText(parseWorkoutActivityData(workout.activity_data));
    const title = workout.title?.trim();
    const sessionLabel = workoutSessionTypeLabel(workout.session_type);
    const detail = sessionLabel ? `${sessionLabel} · ${overview}` : overview;
    const text = title ? `${title}\n${detail}` : detail;
    const result = await createPostForUser({
      authorUserId: authResult.user_id,
      authorUsername: authResult.username,
      authorEmail: authResult.email,
      body: {
        text,
        image_id: workout.photo_id,
      },
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const payload: WorkoutSharePostResponse = { post_id: result.response.post.id };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_share_post_failed", error);
    return NextResponse.json(
      { error: { code: "workout_share_post_failed", message: "Failed to post workout." } },
      { status: 500 },
    );
  }
}
