"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, CloseIcon, DeleteIcon } from "@/app/components/Icons";
import DestructiveConfirmAnimatedModal from "@/app/components/utils/DestructiveConfirmAnimatedModal";
import { useAnimatedModal } from "@/app/components/utils/AnimatedModal";
import DragNumberPicker from "@/app/components/workouts/DragNumberPicker";
import {
  postWithAuth,
  readErrorMessage,
} from "@/app/components/workouts/workoutUiShared";
import { getWorkoutExercise, WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import { Button } from "@/app/ui-components";
import type {
  BodyweightSet,
  EnduranceSet,
  WorkoutActivityData,
  WorkoutCard,
  WorkoutSet,
} from "@/app/types/interfaces";

const REP_OPTIONS = Array.from({ length: 30 }, (_, index) => index + 1);
const WEIGHT_OPTIONS = Array.from({ length: 80 }, (_, index) => (index + 1) * 5);
const MINUTE_OPTIONS = Array.from({ length: 120 }, (_, index) => index + 1);
const MILE_OPTIONS = Array.from({ length: 50 }, (_, index) => index + 1);

const DEFAULT_REPS = 10;
const DEFAULT_WEIGHT = 135;
const DEFAULT_MINUTES = 30;
const DEFAULT_MILES = 3;

type DraftInputs = {
  count: number;
  weight: number;
};

type ActiveWorkoutEditorProps = {
  workout: WorkoutCard;
  isEnding: boolean;
  onEnd: () => void;
  onCancel: () => void;
  onUpdated: (workout: WorkoutCard) => void;
};

function defaultDraftForExercise(exerciseId: string): DraftInputs {
  const exercise = getWorkoutExercise(exerciseId);
  if (exercise?.kind === "endurance") {
    return { count: DEFAULT_MINUTES, weight: DEFAULT_MILES };
  }
  return { count: DEFAULT_REPS, weight: DEFAULT_WEIGHT };
}

function formatSetBubble(exerciseId: string, set: WorkoutSet): string {
  const exercise = getWorkoutExercise(exerciseId);
  if (!exercise) {
    return "?";
  }
  if (exercise.kind === "weighted" && "weight_lbs" in set) {
    return `${set.reps} @ ${set.weight_lbs}`;
  }
  if (exercise.kind === "bodyweight" && "reps" in set && !("weight_lbs" in set)) {
    return `${(set as BodyweightSet).reps}`;
  }
  if (exercise.kind === "endurance" && "distance_miles" in set) {
    const endurance = set as EnduranceSet;
    const minutes = Math.round(endurance.duration_seconds / 60);
    return `${endurance.distance_miles} mi / ${minutes}m`;
  }
  return "?";
}

function buildSetFromDraft(exerciseId: string, draft: DraftInputs): WorkoutSet | null {
  const exercise = getWorkoutExercise(exerciseId);
  if (!exercise) {
    return null;
  }
  if (exercise.kind === "bodyweight") {
    return { reps: draft.count };
  }
  if (exercise.kind === "weighted") {
    return { weight_lbs: draft.weight, reps: draft.count };
  }
  return { duration_seconds: draft.count * 60, distance_miles: draft.weight };
}

export default function ActiveWorkoutEditor({
  workout,
  isEnding,
  onEnd,
  onCancel,
  onUpdated,
}: ActiveWorkoutEditorProps) {
  const [activity, setActivity] = useState<WorkoutActivityData>(workout.activity_data ?? {});
  const [drafts, setDrafts] = useState<Record<string, DraftInputs>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [pendingRemoveSet, setPendingRemoveSet] = useState<{
    exerciseId: string;
    index: number;
  } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const workoutIdRef = useRef(workout.id);
  const removeSetModal = useAnimatedModal();
  const cancelWorkoutModal = useAnimatedModal();

  useEffect(() => {
    workoutIdRef.current = workout.id;
    setActivity(workout.activity_data ?? {});
  }, [workout.id, workout.activity_data]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const persistActivity = async (nextActivity: WorkoutActivityData) => {
    setIsSaving(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-update", {
        workout_id: workoutIdRef.current,
        activity_data: nextActivity,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { workout: WorkoutCard };
      onUpdated(payload.workout);
    } finally {
      setIsSaving(false);
    }
  };

  const schedulePersist = (nextActivity: WorkoutActivityData) => {
    setActivity(nextActivity);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistActivity(nextActivity);
    }, 250);
  };

  const getDraft = (exerciseId: string): DraftInputs =>
    drafts[exerciseId] ?? defaultDraftForExercise(exerciseId);

  const setDraftField = (
    exerciseId: string,
    field: keyof DraftInputs,
    value: number,
  ) => {
    setDrafts((previous) => ({
      ...previous,
      [exerciseId]: {
        ...(previous[exerciseId] ?? defaultDraftForExercise(exerciseId)),
        [field]: value,
      },
    }));
  };

  const onPickExercise = (exerciseId: string) => {
    if (!exerciseId || activity[exerciseId]) {
      return;
    }
    setDrafts((previous) => ({
      ...previous,
      [exerciseId]: defaultDraftForExercise(exerciseId),
    }));
    schedulePersist({ ...activity, [exerciseId]: [] });
  };

  const onAddSet = (exerciseId: string) => {
    const draft = getDraft(exerciseId);
    const set = buildSetFromDraft(exerciseId, draft);
    if (!set) {
      setStatusMessage("Pick reps/weight before adding.");
      return;
    }
    const next = {
      ...activity,
      [exerciseId]: [...(activity[exerciseId] ?? []), set],
    };
    schedulePersist(next);
  };

  const onRemoveSet = (exerciseId: string, index: number) => {
    const nextSets = [...(activity[exerciseId] ?? [])];
    nextSets.splice(index, 1);
    const next = { ...activity };
    if (nextSets.length === 0) {
      delete next[exerciseId];
    } else {
      next[exerciseId] = nextSets;
    }
    schedulePersist(next);
  };

  const onTapSetBubble = (exerciseId: string, index: number) => {
    setPendingRemoveSet({ exerciseId, index });
    removeSetModal.open();
  };

  const onCancelRemoveSet = () => {
    removeSetModal.close({
      onClosed: () => setPendingRemoveSet(null),
    });
  };

  const onConfirmRemoveSet = () => {
    if (!pendingRemoveSet) {
      return;
    }
    onRemoveSet(pendingRemoveSet.exerciseId, pendingRemoveSet.index);
    removeSetModal.close({
      onClosed: () => setPendingRemoveSet(null),
    });
  };

  const onRemoveExercise = (exerciseId: string) => {
    const next = { ...activity };
    delete next[exerciseId];
    schedulePersist(next);
  };

  const onRequestCancel = () => {
    if (isEnding) {
      return;
    }
    const hasSets = Object.values(activity).some((sets) => sets.length > 0);
    if (!hasSets) {
      onCancel();
      return;
    }
    cancelWorkoutModal.open();
  };

  const onConfirmCancel = () => {
    cancelWorkoutModal.close({
      onClosed: () => onCancel(),
    });
  };

  const exerciseIds = Object.keys(activity);
  const availableToAdd = WORKOUT_EXERCISES.filter((exercise) => !activity[exercise.id]);

  return (
    <section className="flex min-h-[33dvh] flex-col gap-3 rounded-2xl border border-border bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Edit workout</h2>
        <button
          type="button"
          className="rounded-lg p-1 text-muted transition hover:bg-bg hover:text-foreground"
          aria-label="Cancel workout"
          disabled={isEnding}
          onClick={onRequestCancel}
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      {availableToAdd.length > 0 ? (
        <div className="relative">
          <select
            value=""
            onChange={(event) => {
              onPickExercise(event.target.value);
            }}
            className="w-full appearance-none rounded-xl border border-border bg-bg py-2.5 pl-3 pr-10 text-sm text-foreground outline-none focus:border-accent"
            aria-label="Add exercise"
          >
            <option value="" disabled>
              Add exercise…
            </option>
            {availableToAdd.map((exercise) => (
              <option key={exercise.id} value={exercise.id}>
                {exercise.name}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
        {exerciseIds.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">
            Pick an exercise from the dropdown above.
          </p>
        ) : null}

        {exerciseIds.map((exerciseId) => {
          const exercise = getWorkoutExercise(exerciseId);
          const sets = activity[exerciseId] ?? [];
          const draft = getDraft(exerciseId);
          const isEndurance = exercise?.kind === "endurance";
          const showWeight = exercise?.kind !== "bodyweight";
          const countOptions = isEndurance ? MINUTE_OPTIONS : REP_OPTIONS;
          const weightOptions = isEndurance ? MILE_OPTIONS : WEIGHT_OPTIONS;
          const countLabel = isEndurance ? "Minutes" : "Reps";
          const weightLabel = isEndurance ? "Miles" : "Weight (lbs)";

          return (
            <div
              key={exerciseId}
              className="grid grid-cols-[minmax(0,1fr)_5.5rem_3.25rem] gap-x-2 gap-y-1.5 border-b border-border p-1"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold text-foreground">
                  {exercise?.name ?? exerciseId}
                </p>
                <button
                  type="button"
                  className="shrink-0 text-muted hover:text-danger"
                  aria-label={`Remove ${exercise?.name ?? exerciseId}`}
                  onClick={() => onRemoveExercise(exerciseId)}
                >
                  <DeleteIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              <DragNumberPicker
                values={countOptions}
                value={draft.count}
                onChange={(next) => setDraftField(exerciseId, "count", next)}
                label={countLabel}
                unit={isEndurance ? "min" : "reps"}
              />

              <button
                type="button"
                onClick={() => onAddSet(exerciseId)}
                className="row-span-2 flex items-center justify-center rounded-lg bg-accent px-1 text-xs font-semibold text-on-accent transition hover:brightness-110"
              >
                Add
              </button>

              <div className="flex min-h-[2.75rem] min-w-0 flex-wrap content-center gap-1.5">
                {sets.length === 0 ? (
                  <span className="text-xs text-muted">No sets yet</span>
                ) : (
                  sets.map((set, index) => (
                    <button
                      key={`${exerciseId}-set-${index}`}
                      type="button"
                      onClick={() => onTapSetBubble(exerciseId, index)}
                      className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:border-danger hover:text-danger"
                      title="Tap to remove set"
                    >
                      {formatSetBubble(exerciseId, set)}
                    </button>
                  ))
                )}
              </div>

              {showWeight ? (
                <DragNumberPicker
                  values={weightOptions}
                  value={draft.weight}
                  onChange={(next) => setDraftField(exerciseId, "weight", next)}
                  label={weightLabel}
                  unit={isEndurance ? "mi" : "lbs"}
                />
              ) : (
                <div />
              )}
            </div>
          );
        })}
      </div>

      {statusMessage ? <p className="text-xs text-danger">{statusMessage}</p> : null}

      <Button
        type="button"
        className="w-full"
        disabled={isEnding}
        onClick={onEnd}
      >
        End workout
      </Button>

      <DestructiveConfirmAnimatedModal
        isPresented={removeSetModal.isPresented}
        isClosing={removeSetModal.isClosing}
        onClose={onCancelRemoveSet}
        onConfirm={onConfirmRemoveSet}
        title="Confirm remove set?"
        message={
          pendingRemoveSet
            ? formatSetBubble(
                pendingRemoveSet.exerciseId,
                (activity[pendingRemoveSet.exerciseId] ?? [])[pendingRemoveSet.index] ?? {
                  reps: 0,
                },
              )
            : ""
        }
        cancelLabel="No"
        confirmLabel="Yes"
        confirmingLabel="Yes"
      />

      <DestructiveConfirmAnimatedModal
        isPresented={cancelWorkoutModal.isPresented}
        isClosing={cancelWorkoutModal.isClosing}
        onClose={() => cancelWorkoutModal.close()}
        onConfirm={onConfirmCancel}
        title="Cancel workout?"
        message="This discards the workout and all logged sets."
        cancelLabel="Keep editing"
        confirmLabel="Cancel workout"
        confirmingLabel="Cancelling…"
      />
    </section>
  );
}
