import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import type { WorkoutsShowTabRequest, WorkoutsShowTabResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutsShowTabRequest;
    if (typeof body.show_workouts_tab !== "boolean") {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "show_workouts_tab boolean is required." } },
        { status: 400 },
      );
    }

    await prisma.users.update({
      where: { id: authResult.user_id },
      data: { show_workouts_tab: body.show_workouts_tab },
    });

    const payload: WorkoutsShowTabResponse = {
      show_workouts_tab: body.show_workouts_tab,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workouts_show_tab_failed", error);
    return NextResponse.json(
      { error: { code: "workouts_show_tab_failed", message: "Failed to update workouts tab setting." } },
      { status: 500 },
    );
  }
}
