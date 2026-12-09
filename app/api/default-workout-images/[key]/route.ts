import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { readDefaultWorkoutImageFile } from "@/app/lib/defaultWorkoutImages";

type RouteContext = {
  params: Promise<{ key: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const { key: rawKey } = await context.params;
    const key = decodeURIComponent(rawKey ?? "").trim();
    const file = await readDefaultWorkoutImageFile(key);
    if (!file) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Default workout image not found." } },
        { status: 404 },
      );
    }

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch (error) {
    console.error("default_workout_image_serve_failed", error);
    return NextResponse.json(
      {
        error: {
          code: "default_workout_image_serve_failed",
          message: "Failed to load default workout image.",
        },
      },
      { status: 500 },
    );
  }
}
