import type { ReactNode } from "react";
import { MENTION_IN_TEXT_RE } from "@/app/lib/mentionText";

export const DEFAULT_MENTION_CLASS_NAME = "font-semibold text-accent";
/** Readable on accent-colored chat bubbles (`text-on-accent`) and surface bubbles. */
export const CHAT_MENTION_CLASS_NAME =
  "font-semibold text-inherit underline underline-offset-2 decoration-current";

export type MentionClickHandler = (username: string) => void;

/** Split plain text into nodes with `@username` highlighted (and optionally clickable). */
export function formatMentionsInText(
  text: string,
  keyPrefix = "m",
  mentionClassName = DEFAULT_MENTION_CLASS_NAME,
  onMentionClick?: MentionClickHandler,
): ReactNode[] {
  if (!text) {
    return [];
  }

  const nodes: ReactNode[] = [];
  const re = new RegExp(MENTION_IN_TEXT_RE.source, MENTION_IN_TEXT_RE.flags);
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const username = match[1]!;
    if (onMentionClick) {
      nodes.push(
        <button
          key={`${keyPrefix}-${key++}`}
          type="button"
          className={`${mentionClassName} cursor-pointer rounded-sm border-0 bg-transparent p-0`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onMentionClick(username);
          }}
        >
          @{username}
        </button>,
      );
    } else {
      nodes.push(
        <span key={`${keyPrefix}-${key++}`} className={mentionClassName}>
          @{username}
        </span>,
      );
    }
    last = match.index + match[0]!.length;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }

  return nodes.length > 0 ? nodes : [text];
}
