import type { MentionCandidate } from "@/app/lib/mentionText";

const userIdByUsername = new Map<string, string>();

export function primeMentionUsernameCache(candidates: MentionCandidate[]): void {
  for (const candidate of candidates) {
    if (!candidate.username || !candidate.user_id) {
      continue;
    }
    userIdByUsername.set(candidate.username.toLowerCase(), candidate.user_id);
  }
}

/** Resolve `@username` to a user id (cached; falls back to username-lookup API). */
export async function resolveMentionUsernameToUserId(
  username: string,
  hints?: MentionCandidate[],
): Promise<string | null> {
  const key = username.trim().toLowerCase();
  if (!key) {
    return null;
  }

  if (hints) {
    primeMentionUsernameCache(hints);
  }

  const cached = userIdByUsername.get(key);
  if (cached) {
    return cached;
  }

  try {
    const response = await fetch("/api/username-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as { user_id?: string; username?: string };
    if (!payload.user_id) {
      return null;
    }
    userIdByUsername.set(key, payload.user_id);
    if (payload.username) {
      userIdByUsername.set(payload.username.toLowerCase(), payload.user_id);
    }
    return payload.user_id;
  } catch {
    return null;
  }
}
