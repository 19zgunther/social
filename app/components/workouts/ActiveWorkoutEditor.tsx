"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, CloseIcon, DeleteIcon } from "@/app/components/Icons";
import DestructiveConfirmAnimatedModal from "@/app/components/utils/DestructiveConfirmAnimatedModal";
import AnimatedModal, { useAnimatedModal } from "@/app/components/utils/AnimatedModal";
import DragNumberPicker from "@/app/components/workouts/DragNumberPicker";
import WorkoutPhotoShare from "@/app/components/workouts/WorkoutPhotoShare";
import {
  postWithAuth,
  readErrorMessage,
} from "@/app/components/workouts/workoutUiShared";
import {
  getCatalogExerciseByName,
  getWorkoutExercise,
  normalizeWorkoutExerciseName,
  OTHER_WORKOUT_EXERCISE_ID,
  parseWorkoutSessionType,
  WORKOUT_EXERCISE_NAME_MAX_LENGTH,
  WORKOUT_EXERCISES,
  WORKOUT_SESSION_TYPES,
  WORKOUT_TITLE_MAX_LENGTH,
} from "@/app/lib/workoutExercises";
import { Button, TextField } from "@/app/ui-components";
import type {
  BodyweightSet,
  EnduranceSet,
  WorkoutActivityData,
  WorkoutCard,
  WorkoutCustomExercise,
  WorkoutExerciseKind,
  WorkoutSessionType,
  WorkoutSet,
} from "@/app/types/interfaces";

const DEFAULT_REPS = 10;
const DEFAULT_WEIGHT = 135;
const DEFAULT_MINUTES = 30;
const DEFAULT_MILES = 3;

const CUSTOM_KINDS: Array<{ id: WorkoutExerciseKind; label: string }> = [
  { id: "bodyweight", label: "Bodyweight" },
  { id: "weighted", label: "Weighted" },
  { id: "endurance", label: "Distance" },
];

type DraftInputs = {
  count: number;
  weight: number;
};

type ActiveWorkoutEditorProps = {
  workout: WorkoutCard;
  customExercises: WorkoutCustomExercise[];
  isEnding: boolean;
  onEnd: (meta: {
    title: string | null;
    session_type: WorkoutSessionType | null;
  }) => void;
  onCancel: () => void;
  onUpdated: (workout: WorkoutCard) => void;
  onCustomExerciseSaved: (exercise: WorkoutCustomExercise) => void;
};

function resolveEditorExercise(
  exerciseId: string,
  activity: WorkoutActivityData,
  customExercises: WorkoutCustomExercise[],
): { id: string; name: string; kind: WorkoutExerciseKind } | null {
  const catalog = getWorkoutExercise(exerciseId);
  if (catalog) {
    return catalog;
  }
  const custom = customExercises.find((exercise) => exercise.id === exerciseId);
  if (custom) {
    return custom;
  }
  const entry = activity[exerciseId];
  if (!entry) {
    return null;
  }
  return { id: exerciseId, name: entry.name, kind: entry.kind };
}

function defaultDraftForKind(kind: WorkoutExerciseKind): DraftInputs {
  if (kind === "endurance") {
    return { count: DEFAULT_MINUTES, weight: DEFAULT_MILES };
  }
  return { count: DEFAULT_REPS, weight: DEFAULT_WEIGHT };
}

function formatSetBubble(
  exercise: { kind: WorkoutExerciseKind },
  set: WorkoutSet,
): string {
  if (exercise.kind === "weighted" && "weight_lbs" in set) {
    return `${set.reps} @ ${set.weight_lbs}`;
  }
  if (exercise.kind === "bodyweight" && "reps" in set && !("weight_lbs" in set)) {
    return `${(set as BodyweightSet).reps}`;
  }
  if (exercise.kind === "endurance" && "distance_miles" in set) {
    const endurance = set as EnduranceSet;
    const minutes = Math.round(endurance.duration_seconds / 60);
    return `${endurance.distance_miles.toFixed(1)} mi / ${minutes}m`;
  }
  return "?";
}

function buildSetFromDraft(
  kind: WorkoutExerciseKind,
  draft: DraftInputs,
): WorkoutSet | null {
  if (kind === "bodyweight") {
    return { reps: draft.count };
  }
  if (kind === "weighted") {
    return { weight_lbs: draft.weight, reps: draft.count };
  }
  return { duration_seconds: draft.count * 60, distance_miles: draft.weight };
}

export default function ActiveWorkoutEditor({
  workout,
  customExercises,
  isEnding,
  onEnd,
  onCancel,
  onUpdated,
  onCustomExerciseSaved,
}: ActiveWorkoutEditorProps) {
  const [activity, setActivity] = useState<WorkoutActivityData>(workout.activity_data ?? {});
  const [titleDraft, setTitleDraft] = useState(workout.title ?? "");
  const [sessionType, setSessionType] = useState<WorkoutSessionType | null>(
    workout.session_type,
  );
  const [drafts, setDrafts] = useState<Record<string, DraftInputs>>({});
  const [statusMessage, setStatusMessage] = useState("");
  const [customName, setCustomName] = useState("");
  const [customKind, setCustomKind] = useState<WorkoutExerciseKind | null>(null);
  const [pendingCustom, setPendingCustom] = useState<{
    name: string;
    kind: WorkoutExerciseKind;
  } | null>(null);
  const [pendingRemoveSet, setPendingRemoveSet] = useState<{
    exerciseId: string;
    index: number;
  } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const titleTimerRef = useRef<number | null>(null);
  const workoutIdRef = useRef(workout.id);
  const titleDraftRef = useRef(titleDraft);
  const sessionTypeRef = useRef(sessionType);
  const finishingCustomRef = useRef(false);
  const removeSetModal = useAnimatedModal();
  const customModal = useAnimatedModal();
  const saveCustomModal = useAnimatedModal();
  const cancelWorkoutModal = useAnimatedModal();

  useEffect(() => {
    workoutIdRef.current = workout.id;
  }, [workout.id]);

  useEffect(() => {
    titleDraftRef.current = titleDraft;
  }, [titleDraft]);

  useEffect(() => {
    sessionTypeRef.current = sessionType;
  }, [sessionType]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (titleTimerRef.current !== null) {
        window.clearTimeout(titleTimerRef.current);
      }
    };
  }, []);

  const persistActivity = async (nextActivity: WorkoutActivityData) => {
    setStatusMessage("");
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
  };

  const persistMeta = async (patch: {
    title?: string | null;
    session_type?: WorkoutSessionType | null;
  }): Promise<boolean> => {
    setStatusMessage("");
    const response = await postWithAuth("/api/workout-update", {
      workout_id: workoutIdRef.current,
      ...patch,
    });
    if (!response.ok) {
      setStatusMessage(await readErrorMessage(response));
      return false;
    }
    const payload = (await response.json()) as { workout: WorkoutCard };
    onUpdated(payload.workout);
    return true;
  };

  const scheduleTitlePersist = (nextTitle: string) => {
    titleDraftRef.current = nextTitle;
    setTitleDraft(nextTitle);
    if (titleTimerRef.current !== null) {
      window.clearTimeout(titleTimerRef.current);
    }
    titleTimerRef.current = window.setTimeout(() => {
      void persistMeta({ title: nextTitle.trim() || null });
    }, 250);
  };

  const onSessionTypeChange = (value: string) => {
    const next = value ? parseWorkoutSessionType(value) : null;
    sessionTypeRef.current = next;
    setSessionType(next);
    void persistMeta({ session_type: next });
  };

  const flushPendingSaves = async (): Promise<boolean> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      await persistActivity(activity);
    }
    if (titleTimerRef.current !== null) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = null;
    }
    return persistMeta({
      title: titleDraftRef.current.trim() || null,
      session_type: sessionTypeRef.current,
    });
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

  const getDraft = (exerciseId: string, kind: WorkoutExerciseKind): DraftInputs =>
    drafts[exerciseId] ?? defaultDraftForKind(kind);

  const setDraftField = (
    exerciseId: string,
    kind: WorkoutExerciseKind,
    field: keyof DraftInputs,
    value: number,
  ) => {
    setDrafts((previous) => ({
      ...previous,
      [exerciseId]: {
        ...(previous[exerciseId] ?? defaultDraftForKind(kind)),
        [field]: value,
      },
    }));
  };

  const addExercise = (exercise: { id: string; name: string; kind: WorkoutExerciseKind }) => {
    if (!exercise.id || activity[exercise.id]) {
      return;
    }
    setDrafts((previous) => ({
      ...previous,
      [exercise.id]: defaultDraftForKind(exercise.kind),
    }));
    schedulePersist({
      ...activity,
      [exercise.id]: { name: exercise.name, kind: exercise.kind, sets: [] },
    });
  };

  const onPickExercise = (exerciseId: string) => {
    if (exerciseId === OTHER_WORKOUT_EXERCISE_ID) {
      setCustomName("");
      setCustomKind(null);
      customModal.open();
      return;
    }
    const exercise = resolveEditorExercise(exerciseId, activity, customExercises);
    if (exercise) {
      addExercise(exercise);
    }
  };

  const onSubmitCustom = () => {
    const name = normalizeWorkoutExerciseName(customName);
    if (!name) {
      setStatusMessage("Enter an exercise name.");
      return;
    }
    if (name.length > WORKOUT_EXERCISE_NAME_MAX_LENGTH) {
      setStatusMessage(`Exercise names can be at most ${WORKOUT_EXERCISE_NAME_MAX_LENGTH} characters.`);
      return;
    }
    if (!customKind) {
      setStatusMessage("Pick bodyweight, weighted, or distance.");
      return;
    }
    const catalog = getCatalogExerciseByName(name);
    if (catalog) {
      addExercise(catalog);
      customModal.close();
      return;
    }
    const existingCustom = customExercises.find(
      (exercise) => exercise.name.toLowerCase() === name.toLowerCase(),
    );
    if (existingCustom) {
      addExercise(existingCustom);
      customModal.close();
      return;
    }
    setPendingCustom({ name, kind: customKind });
    customModal.close({
      onClosed: () => saveCustomModal.open(),
    });
  };

  const finishCustomExercise = async (save: boolean) => {
    if (!pendingCustom || finishingCustomRef.current) {
      return;
    }
    finishingCustomRef.current = true;
    let exercise: WorkoutCustomExercise = {
      id: crypto.randomUUID(),
      name: pendingCustom.name,
      kind: pendingCustom.kind,
    };
    if (save) {
      const response = await postWithAuth("/api/workout-custom-exercise-save", {
        name: pendingCustom.name,
        kind: pendingCustom.kind,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        finishingCustomRef.current = false;
        return;
      }
      const payload = (await response.json()) as { exercise: WorkoutCustomExercise };
      exercise = payload.exercise;
      if (!getWorkoutExercise(exercise.id)) {
        onCustomExerciseSaved(exercise);
      }
    }
    addExercise(exercise);
    saveCustomModal.close({
      onClosed: () => {
        setPendingCustom(null);
        finishingCustomRef.current = false;
      },
    });
  };

  const onAddSet = (exerciseId: string) => {
    const entry = activity[exerciseId];
    if (!entry) {
      return;
    }
    const draft = getDraft(exerciseId, entry.kind);
    const set = buildSetFromDraft(entry.kind, draft);
    if (!set) {
      setStatusMessage("Pick reps/weight before adding.");
      return;
    }
    schedulePersist({
      ...activity,
      [exerciseId]: {
        ...entry,
        sets: [...entry.sets, set],
      },
    });
  };

  const onRemoveSet = (exerciseId: string, index: number) => {
    const entry = activity[exerciseId];
    if (!entry) {
      return;
    }
    const nextSets = [...entry.sets];
    nextSets.splice(index, 1);
    const next = { ...activity };
    if (nextSets.length === 0) {
      delete next[exerciseId];
    } else {
      next[exerciseId] = { ...entry, sets: nextSets };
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
    const hasSets = Object.values(activity).some((entry) => entry.sets.length > 0);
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

  const onEndClick = () => {
    void (async () => {
      const saved = await flushPendingSaves();
      if (!saved) {
        return;
      }
      onEnd({
        title: titleDraftRef.current.trim() || null,
        session_type: sessionTypeRef.current,
      });
    })();
  };

  const exerciseIds = Object.keys(activity);
  const availableCatalog = WORKOUT_EXERCISES.filter((exercise) => !activity[exercise.id]);
  const availableCustom = customExercises.filter((exercise) => !activity[exercise.id]);
  const pendingRemoveEntry = pendingRemoveSet ? activity[pendingRemoveSet.exerciseId] : null;
  const pendingRemoveSetValue =
    pendingRemoveEntry && pendingRemoveSet
      ? pendingRemoveEntry.sets[pendingRemoveSet.index]
      : null;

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

      <TextField
        label="Title"
        value={titleDraft}
        onChange={(event) => scheduleTitlePersist(event.target.value)}
        placeholder="Optional — AI will name it if you skip this"
        maxLength={WORKOUT_TITLE_MAX_LENGTH}
        autoComplete="off"
        disabled={isEnding}
      />

      <div className="relative">
        <select
          value={sessionType ?? ""}
          onChange={(event) => {
            onSessionTypeChange(event.target.value);
          }}
          disabled={isEnding}
          className="w-full appearance-none rounded-xl border border-border bg-bg py-2.5 pl-3 pr-10 text-sm text-foreground outline-none focus:border-accent"
          aria-label="Workout type"
        >
          <option value="">What are you doing?</option>
          {WORKOUT_SESSION_TYPES.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
        <ChevronDownIcon
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
      </div>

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
          {availableCatalog.map((exercise) => (
            <option key={exercise.id} value={exercise.id}>
              {exercise.name}
            </option>
          ))}
          {availableCustom.map((exercise) => (
            <option key={exercise.id} value={exercise.id}>
              {exercise.name}
            </option>
          ))}
          <option value={OTHER_WORKOUT_EXERCISE_ID}>Other</option>
        </select>
        <ChevronDownIcon
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
        {exerciseIds.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">
            Pick an exercise from the dropdown above.
          </p>
        ) : null}

        {exerciseIds.map((exerciseId) => {
          const entry = activity[exerciseId];
          if (!entry) {
            return null;
          }
          const draft = getDraft(exerciseId, entry.kind);
          const isEndurance = entry.kind === "endurance";
          const showWeight = entry.kind !== "bodyweight";
          const countLabel = isEndurance ? "Minutes" : "Reps";
          const weightLabel = isEndurance ? "Miles" : "Weight (lbs)";

          return (
            <div
              key={exerciseId}
              className="grid grid-cols-[minmax(0,1fr)_5.5rem_3.25rem] gap-x-2 gap-y-1.5 border-b border-border p-1"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold text-foreground">
                  {entry.name}
                </p>
                <button
                  type="button"
                  className="shrink-0 text-muted hover:text-danger"
                  aria-label={`Remove ${entry.name}`}
                  onClick={() => onRemoveExercise(exerciseId)}
                >
                  <DeleteIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              <DragNumberPicker
                min={1}
                step={1}
                value={draft.count}
                onChange={(next) => setDraftField(exerciseId, entry.kind, "count", next)}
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
                {entry.sets.length === 0 ? (
                  <span className="text-xs text-muted">No sets yet</span>
                ) : (
                  entry.sets.map((set, index) => (
                    <button
                      key={`${exerciseId}-set-${index}`}
                      type="button"
                      onClick={() => onTapSetBubble(exerciseId, index)}
                      className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:border-danger hover:text-danger"
                      title="Tap to remove set"
                    >
                      {formatSetBubble(entry, set)}
                    </button>
                  ))
                )}
              </div>

              {showWeight ? (
                <DragNumberPicker
                  min={isEndurance ? 0.1 : 1}
                  step={isEndurance ? 0.1 : 1}
                  decimals={isEndurance ? 1 : undefined}
                  value={draft.weight}
                  onChange={(next) => setDraftField(exerciseId, entry.kind, "weight", next)}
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

      <WorkoutPhotoShare workout={workout} onUpdated={onUpdated} />

      {statusMessage ? <p className="text-xs text-danger">{statusMessage}</p> : null}

      <Button
        type="button"
        className="w-full"
        disabled={isEnding}
        onClick={onEndClick}
      >
        End workout
      </Button>

      <AnimatedModal
        isPresented={customModal.isPresented}
        isClosing={customModal.isClosing}
        onClose={customModal.close}
        ariaLabel="Add custom exercise"
        title="Other exercise"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-3 px-4 pb-4 pt-1">
          <TextField
            label="Name"
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            placeholder="Exercise name"
            maxLength={WORKOUT_EXERCISE_NAME_MAX_LENGTH}
            autoComplete="off"
          />
          <div className="flex flex-wrap gap-2">
            {CUSTOM_KINDS.map((kind) => (
              <Button
                key={kind.id}
                type="button"
                size="sm"
                variant={customKind === kind.id ? "primary" : "secondary"}
                onClick={() => setCustomKind(kind.id)}
              >
                {kind.label}
              </Button>
            ))}
          </div>
          <Button type="button" className="w-full" onClick={onSubmitCustom}>
            Add exercise
          </Button>
        </div>
      </AnimatedModal>

      <AnimatedModal
        isPresented={saveCustomModal.isPresented}
        isClosing={saveCustomModal.isClosing}
        onClose={() => {
          void finishCustomExercise(false);
        }}
        ariaLabel="Save custom exercise"
        title="Save this exercise?"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-3 px-4 pb-4 pt-1">
          <p className="text-sm text-foreground">
            Save {pendingCustom?.name ?? "this exercise"} so other people can pick it too?
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => void finishCustomExercise(false)}
            >
              Just this workout
            </Button>
            <Button
              type="button"
              className="flex-1"
              onClick={() => void finishCustomExercise(true)}
            >
              Save
            </Button>
          </div>
        </div>
      </AnimatedModal>

      <DestructiveConfirmAnimatedModal
        isPresented={removeSetModal.isPresented}
        isClosing={removeSetModal.isClosing}
        onClose={onCancelRemoveSet}
        onConfirm={onConfirmRemoveSet}
        title="Confirm remove set?"
        message={
          pendingRemoveEntry && pendingRemoveSetValue
            ? formatSetBubble(pendingRemoveEntry, pendingRemoveSetValue)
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
