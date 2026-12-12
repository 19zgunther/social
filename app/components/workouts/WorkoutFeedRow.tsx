"use client";

import { useCallback, useRef, useState, type ReactNode, type UIEvent } from "react";
import WorkoutCardView from "@/app/components/workouts/WorkoutCardView";
import {
  postWithAuth,
  readErrorMessage,
} from "@/app/components/workouts/workoutUiShared";
import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";
import type { WorkoutCard, WorkoutCommentsData } from "@/app/types/interfaces";

type WorkoutFeedRowProps = {
  title: string;
  items: WorkoutCard[];
  nextCursor: string | null;
  emptyLabel?: string;
  headerMeta?: string;
  headerAction?: ReactNode;
  feedKind: "mine" | "group";
  workoutGroupId?: string;
  currentUserId?: string;
  onOpenWorkout: (card: WorkoutCard) => void;
  onItemsChange: (items: WorkoutCard[], nextCursor: string | null) => void;
};

export default function WorkoutFeedRow({
  title,
  items,
  nextCursor,
  emptyLabel = "No workouts yet",
  headerMeta,
  headerAction,
  feedKind,
  workoutGroupId,
  currentUserId,
  onOpenWorkout,
  onItemsChange,
}: WorkoutFeedRowProps) {
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const loadingRef = useRef(false);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    setIsLoadingMore(true);
    try {
      const path = feedKind === "mine" ? "/api/workout-list" : "/api/workout-group-feed";
      const body =
        feedKind === "mine"
          ? { cursor: nextCursor, limit: 10 }
          : { workout_group_id: workoutGroupId, cursor: nextCursor, limit: 10 };
      const response = await postWithAuth(path, body);
      if (!response.ok) {
        console.error(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as {
        items: WorkoutCard[];
        next_cursor: string | null;
      };
      const seen = new Set(items.map((item) => item.id));
      const merged = [...items];
      for (const item of payload.items) {
        if (!seen.has(item.id)) {
          merged.push(item);
        }
      }
      onItemsChange(merged, payload.next_cursor);
    } finally {
      loadingRef.current = false;
      setIsLoadingMore(false);
    }
  }, [feedKind, items, nextCursor, onItemsChange, workoutGroupId]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    if (target.scrollLeft + target.clientWidth >= target.scrollWidth - 48) {
      void loadMore();
    }
  };

  const onCommentsDataChange = (workoutId: string, commentsData: WorkoutCommentsData) => {
    onItemsChange(
      items.map((item) =>
        item.id === workoutId ? { ...item, comments_data: commentsData } : item,
      ),
      nextCursor,
    );
  };

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          {headerMeta ? (
            <span className="shrink-0 text-xs text-muted">{headerMeta}</span>
          ) : null}
        </div>
        {headerAction}
      </div>
      {items.length === 0 ? (
        <p className="px-1 text-sm text-muted">{emptyLabel}</p>
      ) : (
        <div
          className={`${DONT_SWIPE_TABS_CLASSNAME} flex gap-3 overflow-x-auto overscroll-x-contain px-1 pb-1`}
          onScroll={onScroll}
        >
          {items.map((card) => (
            <WorkoutCardView
              key={card.id}
              card={card}
              currentUserId={currentUserId}
              onCommentsDataChange={onCommentsDataChange}
              onClick={
                currentUserId && card.user_id === currentUserId
                  ? () => onOpenWorkout(card)
                  : undefined
              }
            />
          ))}
          {isLoadingMore ? (
            <div className="flex w-16 shrink-0 items-center justify-center text-xs text-muted">
              …
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
