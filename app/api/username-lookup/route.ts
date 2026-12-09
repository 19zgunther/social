import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { prisma } from "@/app/lib/prisma";

type UsernameLookupBody = {
  username?: string;
};

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  try {
    const body = (await request.json()) as UsernameLookupBody;
    const username = body.username?.trim();
    if (!username) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "username is required." } },
        { status: 400 },
      );
    }

    const user = await prisma.users.findFirst({
      where: {
        username: { equals: username, mode: "insensitive" },
      },
      select: {
        id: true,
        username: true,
      },
    });

    if (!user) {
      return NextResponse.json(
        { error: { code: "user_not_found", message: "User not found." } },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { user_id: user.id, username: user.username },
      { status: 200 },
    );
  } catch (error) {
    console.error("username_lookup_failed", error);
    return NextResponse.json(
      { error: { code: "username_lookup_failed", message: "Failed to look up username." } },
      { status: 500 },
    );
  }
}
