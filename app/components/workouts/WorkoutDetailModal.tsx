"use client";

import CachedImage from "@/app/components/utils/CachedImage";
import AnimatedModal from "@/app/components/utils/AnimatedModal";
import UserProfileImage from "@/app/components/UserProfileImage";
import WorkoutPhotoShare from "@/app/components/workouts/WorkoutPhotoShare";
import {
  formatWorkoutSetLabel,
  formatWorkoutWhen,
  workoutOverviewText,
} from "@/app/components/workouts/workoutUiShared";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import type { WorkoutCard } from "@/app/types/interfaces";

type WorkoutDetailModalProps = {
  isPresented: boolean;
  isClosing: boolean;
  onClose: () => void;
  workout: WorkoutCard | null;
  currentUserId: string;
  onUpdated: (workout: WorkoutCard) => void;
};

export default function WorkoutDetailModal({
  isPresented,
  isClosing,
  onClose,
  workout,
  currentUserId,
  onUpdated,
}: WorkoutDetailModalProps) {
  const isOwnWorkout = Boolean(workout && workout.user_id === currentUserId);
  const title = workout?.title?.trim() || (workout?.is_active ? "Active workout" : "Workout");
  const sessionLabel = workout ? workoutSessionTypeLabel(workout.session_type) : null;
  const exerciseIds = workout ? Object.keys(workout.activity_data) : [];

  return (
    <AnimatedModal
      isPresented={isPresented}
      isClosing={isClosing}
      onClose={onClose}
      ariaLabel="Workout details"
      title={title}
      panelClassName="h-[80dvh] max-w-md bg-bg shadow-xl"
    >
      {workout ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4 pt-1">
          <div className="flex items-center gap-2">
            <UserProfileImage
              userId={workout.user_id}
              sizePx={36}
              alt={`${workout.username} profile`}
              username={workout.username}
              signedUrl={workout.profile_image_url}
              imageId={workout.profile_image_id}
              imageStorageUserId={workout.user_id}
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{workout.username}</p>
              <p className="truncate text-xs text-muted">
                {formatWorkoutWhen(workout)}
                {sessionLabel ? ` · ${sessionLabel}` : ""}
              </p>
            </div>
          </div>

          <p className="text-xs text-muted">{workoutOverviewText(workout.activity_data)}</p>
          {workout.calories_burned !== null ? (
            <p className="text-xs text-muted">~{workout.calories_burned} kcal</p>
          ) : null}

          {workout.photo_id && workout.photo_url && !isOwnWorkout ? (
            <div className="overflow-hidden rounded-xl border border-border">
              <CachedImage
                imageId={workout.photo_id}
                signedUrl={workout.photo_url}
                imageStorageUserId={workout.user_id}
                alt=""
                className="h-40 w-full object-cover"
              />
            </div>
          ) : workout.photo_url && !workout.photo_id && !isOwnWorkout ? (
            // eslint-disable-next-line @next/next/no-img-element -- stock photos served from authenticated app API
            <img
              src={workout.photo_url}
              alt=""
              className="h-40 w-full rounded-xl border border-border object-cover"
            />
          ) : null}

          {exerciseIds.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted">No exercises logged yet.</p>
          ) : (
            <div className="space-y-3">
              {exerciseIds.map((exerciseId) => {
                const entry = workout.activity_data[exerciseId];
                if (!entry) {
                  return null;
                }
                return (
                  <section
                    key={exerciseId}
                    className="rounded-xl border border-border bg-surface px-3 py-2"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{entry.name}</h3>
                      <span className="shrink-0 text-xs text-muted">
                        {entry.sets.length} set{entry.sets.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    {entry.sets.length === 0 ? (
                      <p className="mt-1 text-xs text-muted">No sets logged</p>
                    ) : (
                      <ol className="mt-2 space-y-1">
                        {entry.sets.map((set, index) => (
                          <li
                            key={`${exerciseId}-set-${index}`}
                            className="flex items-center justify-between gap-2 text-sm text-foreground"
                          >
                            <span className="text-xs text-muted">Set {index + 1}</span>
                            <span>{formatWorkoutSetLabel(entry.kind, set)}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {isOwnWorkout ? <WorkoutPhotoShare workout={workout} onUpdated={onUpdated} /> : null}
        </div>
      ) : null}
    </AnimatedModal>
  );
}
