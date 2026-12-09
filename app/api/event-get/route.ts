import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { createThreadBucketImageAccessGrantAsync } from "@/app/api/image_access_grant";
import { prisma } from "@/app/lib/prisma";
import {
  finalizeThreadEventItem,
  loadCohostUserIds,
  type ThreadEventRow,
} from "@/app/lib/threadEvents";
import type {
  EventGetRequest,
  EventGetResponse,
  ThreadItem,
} from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);
  if (authResult.error) {
    console.error("event_get_auth_failed", authResult.error);
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  const userId = authResult.user_id;

  try {
    const body = (await request.json().catch(() => ({}))) as EventGetRequest;
    const eventId = body.event_id?.trim() ?? "";
    if (!eventId) {
      return NextResponse.json(
        { error: { code: "invalid_request", message: "event_id is required." } },
        { status: 400 },
      );
    }

    const row = await prisma.thread_events.findUnique({
      where: { id: eventId },
    });
    if (!row) {
      return NextResponse.json(
        { error: { code: "event_not_found", message: "Event not found." } },
        { status: 404 },
      );
    }

    const threadRow = await prisma.threads.findFirst({
      where: {
        id: row.thread_id,
        OR: [{ owner: userId }, { user_thread_access: { some: { user_id: userId } } }],
      },
      select: {
        id: true,
        name: true,
        created_at: true,
        owner: true,
        image_id: true,
        users: { select: { username: true } },
      },
    });
    if (!threadRow) {
      return NextResponse.json(
        { error: { code: "event_not_found", message: "Event not found or inaccessible." } },
        { status: 404 },
      );
    }

    const cohostUserIds = await loadCohostUserIds(row.id);
    const event = await finalizeThreadEventItem(
      row as ThreadEventRow,
      userId,
      cohostUserIds,
    );

    let image_access_grant: string | null = null;
    if (threadRow.image_id) {
      try {
        image_access_grant = await createThreadBucketImageAccessGrantAsync({
          threadId: threadRow.id,
          imageId: threadRow.image_id,
          viewerUserId: userId,
        });
      } catch (error) {
        console.error("event_get_thread_image_grant_failed", threadRow.id, error);
      }
    }

    const thread: ThreadItem = {
      id: threadRow.id,
      name: threadRow.name,
      created_at: threadRow.created_at.toISOString(),
      owner_user_id: threadRow.owner,
      owner_username: threadRow.users.username,
      image_id: threadRow.image_id,
      image_url: null,
      image_access_grant,
    };

    const payload: EventGetResponse = { thread, event };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("event_get_failed", error);
    return NextResponse.json(
      { error: { code: "event_get_failed", message: "Failed to load event." } },
      { status: 500 },
    );
  }
}
