import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";
import type {
  UserWorkoutProfile,
  WorkoutProfileSetRequest,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as WorkoutProfileSetRequest;
    const weight = typeof body.weight === "number" ? body.weight : Number(body.weight);
    const weightUnit = body.weight_unit === "kg" ? "kg" : "lbs";
    const minWeight = weightUnit === "kg" ? 20 : 50;
    const maxWeight = weightUnit === "kg" ? 320 : 700;
    if (!Number.isFinite(weight) || weight < minWeight || weight > maxWeight) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_weight",
            message: `Enter a weight between ${minWeight} and ${maxWeight} ${weightUnit}.`,
          },
        },
        { status: 400 },
      );
    }

    const row = await prisma.user_workout_profiles.upsert({
      where: { user_id: authResult.user_id },
      create: {
        user_id: authResult.user_id,
        weight,
        weight_unit: weightUnit,
      },
      update: {
        weight,
        weight_unit: weightUnit,
        updated_at: new Date(),
      },
      select: { weight: true, weight_unit: true },
    });

    const payload: UserWorkoutProfile = {
      weight: row.weight,
      weight_unit: row.weight_unit === "kg" ? "kg" : "lbs",
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("workout_profile_set_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "workout_profile_set_failed",
          message: "Failed to save workout weight.",
        },
      },
      { status: 500 },
    );
  }
}
