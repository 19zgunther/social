import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import { buildGroupDetail } from "@/app/lib/workouts/workoutHelpers";
import type {
  WorkoutGroupRespondRequest,
  WorkoutGroupRespondResponse,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutGroupRespondRequest;
    const groupId = body.workout_group_id?.trim();
    if (!groupId || typeof body.accept !== "boolean") {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "workout_group_id and accept are required.",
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
      select: { id: true, accepted: true },
    });
    if (!membership) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Invite not found." } },
        { status: 404 },
      );
    }

    if (!body.accept) {
      await prisma.workout_group_memberships.delete({
        where: { id: membership.id },
      });
      const payload: WorkoutGroupRespondResponse = { ok: true, group: null };
      return NextResponse.json(payload, { status: 200 });
    }

    await prisma.workout_group_memberships.update({
      where: { id: membership.id },
      data: {
        accepted: true,
        accepted_at: new Date(),
      },
    });

    const group = await buildGroupDetail(groupId, authResult.user_id);
    const payload: WorkoutGroupRespondResponse = { ok: true, group };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_group_respond_failed", error);
    return NextResponse.json(
      { error: { code: "workout_group_respond_failed", message: "Failed to respond to invite." } },
      { status: 500 },
    );
  }
}
