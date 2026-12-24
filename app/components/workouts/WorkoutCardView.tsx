"use client";

import { useMemo, useState } from "react";
import CachedImage from "@/app/components/utils/CachedImage";
import EmojiPicker from "@/app/components/utils/EmojiPicker";
import { WorkoutsIcon } from "@/app/components/Icons";
import UserProfileImage from "@/app/components/UserProfileImage";
import {
  findNewEmojiReactionKey,
  RenderReactionEmoji,
  useReactionFly,
} from "@/app/components/ReactionFly";
import { isEmojiOnlyText } from "@/app/lib/notification_text";
import {
  formatWorkoutWhen,
  workoutOverviewText,
} from "@/app/components/workouts/workoutUiShared";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import type { WorkoutCard, WorkoutCommentsData } from "@/app/types/interfaces";

type WorkoutCardViewProps = {
  card: WorkoutCard;
  onClick?: () => void;
  compact?: boolean;
  currentUserId?: string;
  onCommentsDataChange?: (workoutId: string, commentsData: WorkoutCommentsData) => void;
};

export default function WorkoutCardView({
  card,
  onClick,
  compact = false,
  currentUserId,
  onCommentsDataChange,
}: WorkoutCardViewProps) {
  const title = card.title?.trim() || (card.is_active ? "Active workout" : "Workout");
  const sessionLabel = workoutSessionTypeLabel(card.session_type);
  const overview = workoutOverviewText(card.activity_data);
  const className = `flex shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-surface text-left ${
    compact ? "w-[14rem]" : "w-[16.5rem]"
  }`;

  const [isSubmittingReaction, setIsSubmittingReaction] = useState(false);
  const [aboutToDeleteKey, setAboutToDeleteKey] = useState<string | null>(null);
  const {
    beginReactionFly,
    cancelReactionFly,
    setReactionFlyTarget,
    bindReactionEl,
    isFlyingReaction,
    reactionFlyOverlay,
  } = useReactionFly();

  const rootEmojiReactions = useMemo(() => {
    const comments = card.comments_data?.comments ?? {};
    return Object.entries(comments)
      .filter(([, comment]) => !comment.deleted && isEmojiOnlyText(comment.text))
      .sort(([a], [b]) => (a > b ? -1 : a < b ? 1 : 0))
      .map(([timestamp, comment]) => ({
        key: timestamp,
        emoji: comment.text.trim(),
        userId: comment.user_id,
      }));
  }, [card.comments_data]);

  const onSelectEmoji = (emoji: string) => {
    if (!currentUserId || isSubmittingReaction) {
      return;
    }
    const flyId = beginReactionFly(emoji);
    void submitReaction(emoji, flyId);
  };

  const submitReaction = async (emoji: string, reactionFlyId: number) => {
    const previousComments = card.comments_data?.comments;
    setIsSubmittingReaction(true);
    try {
      const response = await fetch("/api/workout-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workout_id: card.id,
          message: emoji,
        }),
      });
      if (!response.ok) {
        cancelReactionFly(reactionFlyId);
        return;
      }
      const payload = (await response.json()) as { comments_data?: WorkoutCommentsData };
      const nextData = payload.comments_data ?? {};
      const targetKey = findNewEmojiReactionKey(
        previousComments,
        nextData.comments,
        [],
        emoji,
        ">",
      );
      if (targetKey) {
        setReactionFlyTarget(reactionFlyId, targetKey);
      } else {
        cancelReactionFly(reactionFlyId);
      }
      onCommentsDataChange?.(card.id, nextData);
    } catch {
      cancelReactionFly(reactionFlyId);
    } finally {
      setIsSubmittingReaction(false);
    }
  };

  const onDeleteOwnReaction = async (reactionKey: string, ownerUserId: string) => {
    if (!currentUserId || ownerUserId !== currentUserId || isSubmittingReaction) {
      return;
    }
    if (aboutToDeleteKey !== reactionKey) {
      setAboutToDeleteKey(reactionKey);
      return;
    }
    setIsSubmittingReaction(true);
    try {
      const response = await fetch("/api/workout-comment", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workout_id: card.id,
          comment_path: [reactionKey],
        }),
      });
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as { comments_data?: WorkoutCommentsData };
      onCommentsDataChange?.(card.id, payload.comments_data ?? {});
      setAboutToDeleteKey(null);
    } finally {
      setIsSubmittingReaction(false);
    }
  };

  const media = (
    <div className={`relative w-full bg-border/30 ${compact ? "h-24" : "h-32"}`}>
      {card.photo_id && card.photo_url ? (
        <CachedImage
          imageId={card.photo_id}
          signedUrl={card.photo_url}
          imageStorageUserId={card.user_id}
          alt=""
          className="h-full w-full object-cover"
        />
      ) : card.photo_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- stock photos served from authenticated app API
        <img src={card.photo_url} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted">
          <WorkoutsIcon className="h-8 w-8 opacity-50" />
        </div>
      )}
      <div className="absolute left-2 top-2 rounded-full ring-2 ring-surface/90">
        <UserProfileImage
          userId={card.user_id}
          sizePx={compact ? 36 : 42}
          alt={`${card.username} profile`}
          username={card.username}
          signedUrl={card.profile_image_url}
          imageId={card.profile_image_id}
          imageStorageUserId={card.user_id}
        />
      </div>
      {card.is_active ? (
        <span className="absolute right-2 top-2 rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-on-accent">
          Live
        </span>
      ) : null}
    </div>
  );

  const body = (
    <div className="flex flex-1 flex-col gap-1 px-3 py-2">
      <p className="break-words text-sm font-semibold leading-snug text-foreground">{title}</p>
      <p className="truncate text-xs text-muted">
        {card.username} · {formatWorkoutWhen(card)}
        {sessionLabel ? ` · ${sessionLabel}` : ""}
      </p>
      <p className="line-clamp-2 text-xs text-muted">{overview}</p>
      {card.calories_burned !== null ? (
        <p className="text-xs text-muted">~{card.calories_burned} kcal</p>
      ) : null}
    </div>
  );

  return (
    <div className={className}>
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="flex w-full flex-col text-left transition hover:bg-border/20"
        >
          {media}
          {body}
        </button>
      ) : (
        <>
          {media}
          {body}
        </>
      )}

      {currentUserId ? (
        <div
          className="flex items-center gap-1 border-t border-border/60 px-2 py-1"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <EmojiPicker
            onSelectEmoji={onSelectEmoji}
            buttonClassName="h-6 border-none px-0.5"
            buttonSmileIconClassName="h-4 w-4"
            disabled={isSubmittingReaction}
          />
          {rootEmojiReactions.length > 0 ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 overflow-hidden">
              {rootEmojiReactions.map((reaction) => {
                const isOwn = reaction.userId === currentUserId;
                const pendingDelete = aboutToDeleteKey === reaction.key;
                return (
                  <button
                    key={reaction.key}
                    type="button"
                    disabled={!isOwn || isSubmittingReaction}
                    onClick={() => {
                      if (isOwn) {
                        void onDeleteOwnReaction(reaction.key, reaction.userId);
                      }
                    }}
                    className={`rounded px-0.5 ${isOwn ? "hover:bg-border/40" : ""} ${
                      pendingDelete ? "ring-1 ring-danger" : ""
                    }`}
                    aria-label={
                      isOwn
                        ? pendingDelete
                          ? "Confirm remove reaction"
                          : "Remove reaction"
                        : "Reaction"
                    }
                  >
                    <span
                      ref={bindReactionEl(reaction.key)}
                      className={isFlyingReaction(reaction.key) ? "opacity-0" : undefined}
                    >
                      <RenderReactionEmoji value={reaction.emoji} />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {reactionFlyOverlay}
    </div>
  );
}
