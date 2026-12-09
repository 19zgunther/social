"use client";

import CachedImage from "@/app/components/utils/CachedImage";
import { WorkoutsIcon } from "@/app/components/Icons";
import {
  formatWorkoutWhen,
  workoutOverviewText,
} from "@/app/components/workouts/workoutUiShared";
import type { WorkoutCard } from "@/app/types/interfaces";

type WorkoutCardViewProps = {
  card: WorkoutCard;
  onClick?: () => void;
  compact?: boolean;
};

export default function WorkoutCardView({
  card,
  onClick,
  compact = false,
}: WorkoutCardViewProps) {
  const title = card.title?.trim() || (card.is_active ? "Active workout" : "Workout");
  const overview = workoutOverviewText(card.activity_data);
  const className = `flex shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-surface text-left ${
    onClick ? "transition hover:bg-border/20" : ""
  } ${compact ? "w-[14rem]" : "w-[16.5rem]"}`;

  const content = (
    <>
      <div className={`relative w-full bg-border/30 ${compact ? "h-24" : "h-32"}`}>
        {card.photo_id && card.photo_url ? (
          <CachedImage
            imageId={card.photo_id}
            signedUrl={card.photo_url}
            imageStorageUserId={card.user_id}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted">
            <WorkoutsIcon className="h-8 w-8 opacity-50" />
          </div>
        )}
        {card.is_active ? (
          <span className="absolute left-2 top-2 rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-on-accent">
            Live
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3 py-2">
        <p className="break-words text-sm font-semibold leading-snug text-foreground">{title}</p>
        <p className="truncate text-xs text-muted">
          {card.username} · {formatWorkoutWhen(card)}
        </p>
        <p className="line-clamp-2 text-xs text-muted">{overview}</p>
      </div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {content}
      </button>
    );
  }

  return <div className={className}>{content}</div>;
}
