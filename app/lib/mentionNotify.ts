import { prisma } from "@/app/lib/prisma";
import { sendPushToUsers } from "@/app/lib/push_notifications";
import { sanitizeNotificationText } from "@/app/lib/notification_text";
import { parseMentionUsernames } from "@/app/lib/mentionText";

export async function resolveMentionedUserIds(input: {
  text: string;
  excludeUserId: string;
  /** When set, only these users can be notified (e.g. friends or thread members). */
  allowedUserIds?: ReadonlySet<string>;
}): Promise<string[]> {
  const usernames = parseMentionUsernames(input.text);
  if (usernames.length === 0) {
    return [];
  }

  const users = await prisma.users.findMany({
    where: {
      OR: usernames.map((username) => ({
        username: { equals: username, mode: "insensitive" as const },
      })),
    },
    select: {
      id: true,
      username: true,
    },
  });

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const user of users) {
    if (user.id === input.excludeUserId || seen.has(user.id)) {
      continue;
    }
    if (input.allowedUserIds && !input.allowedUserIds.has(user.id)) {
      continue;
    }
    seen.add(user.id);
    ids.push(user.id);
  }
  return ids;
}

export function buildMentionPushPayload(input: {
  actorUsername: string;
  text: string;
  url: string;
  thread_id?: string;
}): { title: string; body: string; url: string; thread_id?: string } {
  const sanitized = sanitizeNotificationText(input.text);
  const previewSource = sanitized || "Mentioned you";
  const previewText =
    previewSource.length > 80 ? `${previewSource.slice(0, 77)}...` : previewSource;
  return {
    title: "Mention",
    body: `${input.actorUsername} @atted you: ${previewText}`,
    url: input.url,
    ...(input.thread_id ? { thread_id: input.thread_id } : {}),
  };
}

export async function notifyMentionedUsers(input: {
  text: string;
  actorUserId: string;
  actorUsername: string;
  allowedUserIds?: ReadonlySet<string>;
  url: string;
  thread_id?: string;
}): Promise<string[]> {
  const mentionedUserIds = await resolveMentionedUserIds({
    text: input.text,
    excludeUserId: input.actorUserId,
    allowedUserIds: input.allowedUserIds,
  });
  if (mentionedUserIds.length === 0) {
    return [];
  }

  const payload = buildMentionPushPayload({
    actorUsername: input.actorUsername,
    text: input.text,
    url: input.url,
    thread_id: input.thread_id,
  });

  void sendPushToUsers({
    recipientUserIds: mentionedUserIds,
    payload,
  }).catch((error) => {
    console.error("mention_push_dispatch_failed", error);
  });

  return mentionedUserIds;
}
