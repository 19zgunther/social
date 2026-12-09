"use client";

import type { CSSProperties } from "react";
import CachedImage from "@/app/components/utils/CachedImage";
import { CHAT_MENTION_CLASS_NAME } from "@/app/components/utils/formatMentions";
import { linkifyHttpsText } from "@/app/components/utils/linkifyHttpsText";
import {
  customEmojiUuidFromToken,
  CustomEmoji,
} from "@/app/lib/customEmojiCanvas";
import { isEmojiOnlyText } from "@/app/lib/notification_text";
import type { ImageOverlayData, ThreadMessage } from "@/app/types/interfaces";

export type ThreadMessageBubbleImageInteraction = "chat" | "options";

type ThreadMessageBubbleContentProps = {
  message: ThreadMessage;
  messageImageOverlay: ImageOverlayData | null;
  imageInteraction: ThreadMessageBubbleImageInteraction;
  onOpenImageViewer: () => void;
  onImageLoaded?: () => void;
  onMentionClick?: (username: string) => void;
};

export function ThreadMessageBubbleContent({
  message,
  messageImageOverlay,
  imageInteraction,
  onOpenImageViewer,
  onImageLoaded,
  onMentionClick,
}: ThreadMessageBubbleContentProps) {
  const hasText = message.text.trim().length > 0;
  const hasImage = Boolean(
    message.image_id &&
      (message.image_url || (message.image_access_grant && message.created_by)),
  );
  const isImageOnly = hasImage && !hasText;
  const isEmojiOnly = !hasImage && isEmojiOnlyText(message.text);
  const customEmojiUuid = customEmojiUuidFromToken(message.text);

  return (
    <>
      {!isImageOnly ? (
        customEmojiUuid ? (
          <CustomEmoji
            key={message.id}
            uuid={customEmojiUuid}
            sizeClassName={isEmojiOnly ? "h-14 w-14" : "h-7 w-7"}
          />
        ) : isEmojiOnly ? (
          <p className="break-words whitespace-pre-wrap text-[1.75rem] leading-none [-webkit-touch-callout:none]">
            {message.text.trim()}
          </p>
        ) : (
          <p className="break-words whitespace-pre-wrap [-webkit-touch-callout:none]">
            {linkifyHttpsText(message.text, "u", CHAT_MENTION_CLASS_NAME, onMentionClick)}
          </p>
        )
      ) : null}
      {hasImage ? (
        <div className={`relative ${!isImageOnly ? "mt-1" : ""}`}>
          <button
            type="button"
            className="block w-full cursor-zoom-in rounded-xl border-0 bg-transparent p-0"
            onClick={(event) => {
              if (imageInteraction === "chat") { event.stopPropagation(); }
              onOpenImageViewer();
            }}
            onContextMenu={(event) => { 
              if (imageInteraction === "chat") { event.preventDefault(); }
            }}
          >
            <CachedImage
              signedUrl={message.image_url}
              imageAccessGrant={message.image_access_grant ?? null}
              imageStorageUserId={message.created_by}
              imageId={message.image_id}
              alt="Thread message attachment"
              className="max-h-[100vh] w-full rounded-xl object-cover"
              loading="lazy"
              {...(onImageLoaded ? { onLoad: onImageLoaded } : {})}
            />
          </button>
          {messageImageOverlay ? (
            <div
              className="pointer-events-none absolute left-0 right-0 -translate-y-1/2 bg-black/45 px-3 py-2 text-center text-sm font-semibold text-white"
              style={{ top: `${messageImageOverlay.y_ratio * 100}%` }}
            >
              {messageImageOverlay.text}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function threadMessageBubbleShellClassName(
  isOwnMessage: boolean,
  isImageOnly: boolean,
  depth: number,
  touchMode: "chat" | "static",
  isEmojiOnly = false,
): string {
  const base =
    touchMode === "chat"
      ? "relative max-w-[85%] touch-pan-y select-none [-webkit-touch-callout:none] text-sm"
      : "relative max-w-[85%] select-none text-sm";
  const shape = isEmojiOnly
    ? `w-fit ${isOwnMessage ? "ml-auto" : "mr-auto"}`
    : isImageOnly
      ? `${isOwnMessage ? "ml-auto" : ""}`
      : `rounded-2xl px-3 py-1.5 shadow-sm ${isOwnMessage
        ? "ml-auto rounded-br-sm bg-accent text-on-accent"
        : "rounded-bl-sm bg-surface text-foreground"
      }`;
  const thread = depth > 0 && !isEmojiOnly ? "ml-5 border-l border-border/60" : "";
  return `${base} ${shape} ${thread}`;
}

export function threadMessageBubbleShellStyle(depth: number): CSSProperties | undefined {
  return depth > 0 ? { width: "calc(85% - 1.25rem)" } : undefined;
}
