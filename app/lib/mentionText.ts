export type MentionCandidate = {
  user_id: string;
  username: string;
};

/** Username characters allowed after `@` in mentions (hyphen escaped for char classes). */
export const MENTION_USERNAME_CHARS = "A-Za-z0-9._\\-";

const MENTION_IN_TEXT_RE = new RegExp(
  `(?<![${MENTION_USERNAME_CHARS}])@([${MENTION_USERNAME_CHARS}]{1,64})\\b`,
  "g",
);

const ACTIVE_MENTION_RE = new RegExp(
  `(?:^|[^${MENTION_USERNAME_CHARS}@])@([${MENTION_USERNAME_CHARS}]*)$`,
);

/** Unique usernames referenced via `@username` in text (order preserved). */
export function parseMentionUsernames(text: string): string[] {
  if (!text) {
    return [];
  }
  const found: string[] = [];
  const seen = new Set<string>();
  const re = new RegExp(MENTION_IN_TEXT_RE.source, MENTION_IN_TEXT_RE.flags);
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const username = match[1]!;
    const key = username.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    found.push(username);
  }
  return found;
}

export type ActiveMentionQuery = {
  /** Index of the `@` in `text`. */
  start: number;
  /** Characters typed after `@` (may be empty). */
  query: string;
};

/** Detect an in-progress `@mention` ending at `caretIndex`. */
export function getActiveMentionQuery(
  text: string,
  caretIndex: number,
): ActiveMentionQuery | null {
  if (caretIndex < 0 || caretIndex > text.length) {
    return null;
  }
  const before = text.slice(0, caretIndex);
  const match = ACTIVE_MENTION_RE.exec(before);
  if (!match) {
    return null;
  }
  const query = match[1] ?? "";
  const start = before.length - query.length - 1;
  if (start < 0 || text[start] !== "@") {
    return null;
  }
  return { start, query };
}

/** Replace `@query` with `@username ` and return the new caret position. */
export function insertMentionAt(
  text: string,
  mentionStart: number,
  queryLength: number,
  username: string,
): { text: string; caret: number } {
  const before = text.slice(0, mentionStart);
  const after = text.slice(mentionStart + 1 + queryLength);
  const inserted = `@${username} `;
  return {
    text: `${before}${inserted}${after}`,
    caret: before.length + inserted.length,
  };
}

export function filterMentionCandidates<T extends { username: string }>(
  candidates: T[],
  query: string,
): T[] {
  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? candidates.filter((candidate) => candidate.username.toLowerCase().includes(normalized))
    : [...candidates];
  return filtered.sort((a, b) => {
    const aName = a.username.toLowerCase();
    const bName = b.username.toLowerCase();
    if (normalized) {
      const aRank = aName === normalized ? 0 : aName.startsWith(normalized) ? 1 : 2;
      const bRank = bName === normalized ? 0 : bName.startsWith(normalized) ? 1 : 2;
      if (aRank !== bRank) {
        return aRank - bRank;
      }
    }
    return aName.localeCompare(bName, undefined, { sensitivity: "base" });
  });
}

export { MENTION_IN_TEXT_RE };
