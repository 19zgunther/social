import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutGroupGetRequest, WorkoutGroupGetResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupGetRequest;
    const groupId = body.workout_group_id?.trim();
    if (!groupId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "workout_group_id is required." } },
        { status: 400 },
      );
    }

    const group = await buildGroupDetail(groupId, authResult.user_id);
    if (!group) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Group not found." } },
        { status: 404 },
      );
    }
    const payload: WorkoutGroupGetResponse = { group };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_get_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_get_failed", message: "Failed to load group." } },
      { status: 500 },
    );
  }
}
