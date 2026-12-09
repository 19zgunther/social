import type { ReactNode } from "react";
import {
  DEFAULT_MENTION_CLASS_NAME,
  formatMentionsInText,
  type MentionClickHandler,
} from "@/app/components/utils/formatMentions";

const HTTPS_URL_RE = /https:\/\/\S+/gi;

const TRAILING_URL_PUNCT = new Set(".,;:!?)]}\"'");

function trimUrlForHref(raw: string): { href: string; rest: string } {
  let end = raw.length;
  while (end > 0 && TRAILING_URL_PUNCT.has(raw[end - 1]!)) {
    end -= 1;
  }
  return { href: raw.slice(0, end), rest: raw.slice(end) };
}

function pushPlainSegment(
  nodes: ReactNode[],
  text: string,
  keyPrefix: string,
  keyStart: number,
  mentionClassName: string,
  onMentionClick?: MentionClickHandler,
): number {
  if (!text) {
    return keyStart;
  }
  const mentioned = formatMentionsInText(
    text,
    `${keyPrefix}-m${keyStart}`,
    mentionClassName,
    onMentionClick,
  );
  for (const node of mentioned) {
    nodes.push(node);
  }
  return keyStart + 1;
}

/** Turns segments starting with https:// into external links; highlights @mentions in plain text. */
export function linkifyHttpsText(
  text: string,
  keyPrefix = "u",
  mentionClassName = DEFAULT_MENTION_CLASS_NAME,
  onMentionClick?: MentionClickHandler,
): ReactNode {
  const nodes: ReactNode[] = [];
  let last = 0;
  const re = new RegExp(HTTPS_URL_RE.source, HTTPS_URL_RE.flags);
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      key = pushPlainSegment(
        nodes,
        text.slice(last, match.index),
        keyPrefix,
        key,
        mentionClassName,
        onMentionClick,
      );
    }
    const raw = match[0];
    const { href, rest } = trimUrlForHref(raw);
    if (href.length > 0) {
      nodes.push(
        <a
          key={`${keyPrefix}-${key++}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-inherit underline underline-offset-2"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {href}
        </a>,
      );
    }
    if (rest.length > 0) {
      key = pushPlainSegment(nodes, rest, keyPrefix, key, mentionClassName, onMentionClick);
    }
    last = match.index + raw.length;
  }
  if (last < text.length) {
    key = pushPlainSegment(
      nodes,
      text.slice(last),
      keyPrefix,
      key,
      mentionClassName,
      onMentionClick,
    );
  }
  if (nodes.length === 0) {
    return text;
  }
  return nodes;
}
