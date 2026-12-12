import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { getOrCreateDailyOverview } from "@/app/lib/workouts/workoutDailyOverview";
import type {
  WorkoutDailyOverviewRequest,
  WorkoutDailyOverviewResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as WorkoutDailyOverviewRequest;
    const result = await getOrCreateDailyOverview({
      userId: authResult.user_id,
      username: authResult.username,
      timezone: body.timezone,
    });
    const payload: WorkoutDailyOverviewResponse = result;
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_daily_overview_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "workout_daily_overview_failed",
          message: "Failed to load daily workout overview.",
        },
      },
      { status: 500 },
    );
  }
}
