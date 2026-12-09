import type { MentionCandidate } from "@/app/lib/mentionText";
import type { FriendRequestsListResponse } from "@/app/types/interfaces";

let cachedFriends: MentionCandidate[] | null = null;
let inflight: Promise<MentionCandidate[]> | null = null;

/** Lazily load accepted friends for @mention autocomplete (module-cached). */
export function loadMentionFriendCandidates(): Promise<MentionCandidate[]> {
  if (cachedFriends) {
    return Promise.resolve(cachedFriends);
  }
  if (inflight) {
    return inflight;
  }

  inflight = (async () => {
    try {
      const response = await fetch("/api/friend-requests-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        return [];
      }
      const payload = (await response.json()) as FriendRequestsListResponse;
      const candidates = (payload.accepted_friends ?? []).map((friend) => ({
        user_id: friend.user_id,
        username: friend.username,
      }));
      cachedFriends = candidates;
      return candidates;
    } catch {
      return [];
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}
