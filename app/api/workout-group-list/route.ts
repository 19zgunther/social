import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { buildGroupSummariesForUser } from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutGroupListResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const bundle = await buildGroupSummariesForUser(authResult.user_id);
    const payload: WorkoutGroupListResponse = {
      groups: bundle.groups,
      pending_invites: bundle.pending_invites,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_list_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_list_failed", message: "Failed to list groups." } },
      { status: 500 },
    );
  }
}
