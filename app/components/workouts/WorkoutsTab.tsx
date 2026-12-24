"use client";

import { useCallback, useEffect, useState } from "react";
import Loader from "@/app/components/Loader";
import { MoreIcon, AddIcon, WorkoutsIcon } from "@/app/components/Icons";
import ActiveWorkoutEditor from "@/app/components/workouts/ActiveWorkoutEditor";
import StartWorkoutButton from "@/app/components/workouts/StartWorkoutButton";
import WorkoutActivityHeatmap from "@/app/components/workouts/WorkoutActivityHeatmap";
import WorkoutDailyOverview from "@/app/components/workouts/WorkoutDailyOverview";
import WorkoutFeedRow from "@/app/components/workouts/WorkoutFeedRow";
import WorkoutMaxWeightChart from "@/app/components/workouts/WorkoutMaxWeightChart";
import WorkoutPhotoShare from "@/app/components/workouts/WorkoutPhotoShare";
import {
  CreateWorkoutGroupModal,
  ManageWorkoutGroupModal,
} from "@/app/components/workouts/WorkoutGroupModals";
import {
  postWithAuth,
  readErrorMessage,
} from "@/app/components/workouts/workoutUiShared";
import AnimatedModal, { useAnimatedModal } from "@/app/components/utils/AnimatedModal";
import { WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import { Button, IconButton, TextField } from "@/app/ui-components";
import type {
  UserWorkoutProfile,
  WorkoutActivityDay,
  WorkoutCard,
  WorkoutCustomExercise,
  WorkoutDailyOverview as WorkoutDailyOverviewData,
  WorkoutDailyOverviewResponse,
  WorkoutGroupDetail,
  WorkoutGroupSummary,
  WorkoutHomeResponse,
  WorkoutSessionType,
  WorkoutStatsRange,
  WorkoutStatsResponse,
  WorkoutWeightUnit,
} from "@/app/types/interfaces";

const RANGES: WorkoutStatsRange[] = ["weekly", "monthly", "3monthly", "yearly"];
const STATS_SELECT_CLASS =
  "appearance-none rounded-md border border-border bg-surface bg-[length:12px] bg-[position:right_12px_center] bg-no-repeat py-1.5 pl-3 pr-9 text-xs text-foreground";
const STATS_SELECT_CHEVRON_STYLE = {
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%9ca3af' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
} as const;

type WorkoutsTabProps = {
  currentUserId: string;
  isActive: boolean;
};

export default function WorkoutsTab({ currentUserId, isActive }: WorkoutsTabProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState("");
  const [activeWorkout, setActiveWorkout] = useState<WorkoutCard | null>(null);
  const [stats, setStats] = useState<WorkoutStatsResponse | null>(null);
  const [activityDays, setActivityDays] = useState<WorkoutActivityDay[]>([]);
  const [dailyOverview, setDailyOverview] = useState<WorkoutDailyOverviewData | null>(null);
  const [isGeneratingOverview, setIsGeneratingOverview] = useState(false);
  const [workoutProfile, setWorkoutProfile] = useState<UserWorkoutProfile>({
    weight: null,
    weight_unit: "lbs",
  });
  const [weightDraft, setWeightDraft] = useState("");
  const [weightUnitDraft, setWeightUnitDraft] = useState<WorkoutWeightUnit>("lbs");
  const [isSavingWeight, setIsSavingWeight] = useState(false);
  const [myWorkouts, setMyWorkouts] = useState<WorkoutCard[]>([]);
  const [myCursor, setMyCursor] = useState<string | null>(null);
  const [customExercises, setCustomExercises] = useState<WorkoutCustomExercise[]>([]);
  const [photoWorkout, setPhotoWorkout] = useState<WorkoutCard | null>(null);
  const [groups, setGroups] = useState<WorkoutGroupSummary[]>([]);
  const [chartExerciseId, setChartExerciseId] = useState(
    WORKOUT_EXERCISES[0]?.id ?? "squats",
  );
  const [chartRange, setChartRange] = useState<WorkoutStatsRange>("monthly");
  const [isMutating, setIsMutating] = useState(false);
  const [managingGroup, setManagingGroup] = useState<WorkoutGroupSummary | null>(null);

  const createGroupModal = useAnimatedModal();
  const manageGroupModal = useAnimatedModal();
  const weightModal = useAnimatedModal();
  const photoModal = useAnimatedModal();

  const loadHome = useCallback(async () => {
    setIsLoading(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-home", {});
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as WorkoutHomeResponse;
      setActiveWorkout(payload.active_workout);
      setStats(payload.stats);
      setActivityDays(payload.activity_days ?? []);
      setDailyOverview(payload.daily_overview ?? null);
      setWorkoutProfile(
        payload.workout_profile ?? { weight: null, weight_unit: "lbs" },
      );
      setChartExerciseId(payload.stats.exercise_id);
      setChartRange(payload.stats.range);
      setMyWorkouts(payload.my_workouts.items);
      setMyCursor(payload.my_workouts.next_cursor);
      setCustomExercises(payload.custom_exercises ?? []);
      setGroups(payload.groups);
    } catch {
      setStatusMessage("Failed to load workouts.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadDailyOverview = useCallback(async () => {
    setIsGeneratingOverview(true);
    try {
      const response = await postWithAuth("/api/workout-daily-overview", {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as WorkoutDailyOverviewResponse;
      setDailyOverview(payload.overview);
    } catch {
      // Keep the cached overview if generation fails.
    } finally {
      setIsGeneratingOverview(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    void loadHome();
  }, [isActive, loadHome]);

  useEffect(() => {
    if (!isActive || isLoading) {
      return;
    }
    void loadDailyOverview();
  }, [isActive, isLoading, loadDailyOverview]);

  const openWeightModal = () => {
    setWeightDraft(workoutProfile.weight !== null ? String(workoutProfile.weight) : "");
    setWeightUnitDraft(workoutProfile.weight_unit);
    weightModal.open();
  };

  const onSaveWeight = async () => {
    const parsed = Number(weightDraft);
    if (!Number.isFinite(parsed)) {
      setStatusMessage("Enter a valid weight.");
      return;
    }
    setIsSavingWeight(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-profile-set", {
        weight: parsed,
        weight_unit: weightUnitDraft,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as UserWorkoutProfile;
      setWorkoutProfile(payload);
      weightModal.close();
      void loadHome();
    } finally {
      setIsSavingWeight(false);
    }
  };

  const refreshStats = useCallback(
    async (exerciseId: string, range: WorkoutStatsRange) => {
      const response = await postWithAuth("/api/workout-stats", {
        exercise_id: exerciseId,
        range,
      });
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as WorkoutStatsResponse;
      setStats(payload);
    },
    [],
  );

  const onStartWorkout = async () => {
    if (isMutating) {
      return;
    }
    setIsMutating(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-start", {});
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { workout: WorkoutCard };
      setActiveWorkout(payload.workout);
      setMyWorkouts((previous) => [
        payload.workout,
        ...previous.filter((row) => row.id !== payload.workout.id),
      ]);
      const startedDate = payload.workout.started_at.slice(0, 10);
      setActivityDays((previous) => {
        const existing = previous.find((day) => day.date === startedDate);
        if (!existing) {
          return [...previous, { date: startedDate, workout_count: 1 }];
        }
        return previous.map((day) =>
          day.date === startedDate
            ? { ...day, workout_count: day.workout_count + 1 }
            : day,
        );
      });
    } finally {
      setIsMutating(false);
    }
  };

  const onEndWorkout = async (options?: {
    discard?: boolean;
    title?: string | null;
    session_type?: WorkoutSessionType | null;
  }) => {
    if (!activeWorkout || isMutating) {
      return;
    }
    const endingWorkoutId = activeWorkout.id;
    setIsMutating(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-end", {
        workout_id: endingWorkoutId,
        discard: options?.discard === true,
        title: options?.title,
        session_type: options?.session_type,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as {
        workout: WorkoutCard | null;
        discarded?: boolean;
      };
      setActiveWorkout(null);
      const endedWorkout = payload.workout;
      if (payload.discarded || !endedWorkout) {
        setMyWorkouts((previous) => previous.filter((row) => row.id !== endingWorkoutId));
      } else {
        setMyWorkouts((previous) =>
          previous.map((row) => (row.id === endedWorkout.id ? endedWorkout : row)),
        );
      }
      void refreshStats(chartExerciseId, chartRange);
      void loadHome();
    } finally {
      setIsMutating(false);
    }
  };

  const onActiveWorkoutUpdated = (workout: WorkoutCard) => {
    setActiveWorkout(workout);
    setMyWorkouts((previous) => {
      const without = previous.filter((row) => row.id !== workout.id);
      return [workout, ...without];
    });
  };

  const onRespondInvite = async (groupId: string, accept: boolean) => {
    setIsMutating(true);
    try {
      const response = await postWithAuth("/api/workout-group-respond", {
        workout_group_id: groupId,
        accept,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      await loadHome();
    } finally {
      setIsMutating(false);
    }
  };

  const replaceGroup = (next: WorkoutGroupDetail | null, previousId: string) => {
    if (!next) {
      setGroups((rows) => rows.filter((row) => row.id !== previousId));
      return;
    }
    setGroups((rows) =>
      rows.map((row) =>
        row.id === next.id
          ? {
              ...row,
              ...next,
              feed: next.feed,
            }
          : row,
      ),
    );
  };

  if (isLoading && !stats) {
    return (
      <div className="flex h-full items-center justify-center bg-bg">
        <Loader />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <WorkoutsIcon className="h-5 w-5 text-foreground" />
        <h1 className="text-lg font-semibold text-foreground">Workouts</h1>
        <button
          type="button"
          onClick={openWeightModal}
          className="create-post-rgb-border ml-auto rounded-lg px-2.5 py-1 text-xs font-semibold"
        >
          <span className="create-post-rgb-text">
            {workoutProfile.weight === null
              ? "Set your weight"
              : `Edit your weight ${workoutProfile.weight} ${workoutProfile.weight_unit}`}
          </span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
        {activeWorkout ? (
          <ActiveWorkoutEditor
            key={activeWorkout.id}
            workout={activeWorkout}
            customExercises={customExercises}
            isEnding={isMutating}
            onEnd={(meta) => void onEndWorkout(meta)}
            onCancel={() => void onEndWorkout({ discard: true })}
            onUpdated={onActiveWorkoutUpdated}
            onCustomExerciseSaved={(exercise) => {
              setCustomExercises((previous) =>
                [...previous.filter((row) => row.id !== exercise.id), exercise].sort((a, b) =>
                  a.name.localeCompare(b.name),
                ),
              );
            }}
          />
        ) : (
          <StartWorkoutButton
            disabled={isMutating}
            onClick={() => void onStartWorkout()}
          />
        )}

        <WorkoutDailyOverview
          overview={dailyOverview}
          isGenerating={isGeneratingOverview}
        />

        {!activeWorkout ? (
          <>
            <WorkoutActivityHeatmap days={activityDays} />
            <section className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Stats</h2>
                <p className="text-xs text-muted">
                  {stats?.exercises_past_month ?? 0} exercises in the past month
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={chartExerciseId}
                  onChange={(event) => {
                    const next = event.target.value;
                    setChartExerciseId(next);
                    void refreshStats(next, chartRange);
                  }}
                  className={STATS_SELECT_CLASS}
                  style={STATS_SELECT_CHEVRON_STYLE}
                >
                  {WORKOUT_EXERCISES.map((exercise) => (
                    <option key={exercise.id} value={exercise.id}>
                      {exercise.name}
                    </option>
                  ))}
                  {customExercises.map((exercise) => (
                    <option key={exercise.id} value={exercise.id}>
                      {exercise.name}
                    </option>
                  ))}
                </select>
                <select
                  value={chartRange}
                  onChange={(event) => {
                    const next = event.target.value as WorkoutStatsRange;
                    setChartRange(next);
                    void refreshStats(chartExerciseId, next);
                  }}
                  className={STATS_SELECT_CLASS}
                  style={STATS_SELECT_CHEVRON_STYLE}
                >
                  {RANGES.map((range) => (
                    <option key={range} value={range}>
                      {range === "3monthly" ? "3 months" : range}
                    </option>
                  ))}
                </select>
              </div>
              <WorkoutMaxWeightChart
                points={stats?.series ?? []}
                range={chartRange}
                unitLabel={stats?.unit_label ?? "lbs"}
                emptyLabel={
                  stats?.metric === "max_reps"
                    ? "No rep data yet"
                    : stats?.metric === "max_distance_miles"
                      ? "No distance data yet"
                      : "No max-weight data yet"
                }
              />
            </section>
          </>
        ) : null}

        <WorkoutFeedRow
          title="Your workouts"
          items={myWorkouts}
          nextCursor={myCursor}
          feedKind="mine"
          currentUserId={currentUserId}
          onOpenWorkout={(card) => {
            setPhotoWorkout(card);
            photoModal.open();
          }}
          onItemsChange={(items, nextCursor) => {
            setMyWorkouts(items);
            setMyCursor(nextCursor);
          }}
        />

        {groups.map((group) => (
          <div key={group.id} className="space-y-2">
            {group.pending_invite ? (
              <div className="rounded-lg border border-border bg-surface px-3 py-3">
                <p className="text-sm font-semibold text-foreground">
                  Invite: {group.name}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {group.member_count} {group.member_count === 1 ? "member" : "members"}
                  </span>
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isMutating}
                    onClick={() => void onRespondInvite(group.id, true)}
                  >
                    Accept
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isMutating}
                    onClick={() => void onRespondInvite(group.id, false)}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ) : (
              <WorkoutFeedRow
                title={group.name}
                headerMeta={`${group.member_count} ${group.member_count === 1 ? "member" : "members"}`}
                items={group.feed.items}
                nextCursor={group.feed.next_cursor}
                feedKind="group"
                workoutGroupId={group.id}
                currentUserId={currentUserId}
                emptyLabel="No group workouts yet"
                headerAction={
                  <IconButton
                    type="button"
                    aria-label={`Manage ${group.name}`}
                    onClick={() => {
                      setManagingGroup(group);
                      manageGroupModal.open();
                    }}
                  >
                    <MoreIcon className="h-4 w-4" />
                  </IconButton>
                }
                onOpenWorkout={(card) => {
                  if (card.user_id !== currentUserId) {
                    return;
                  }
                  setPhotoWorkout(card);
                  photoModal.open();
                }}
                onItemsChange={(items, nextCursor) => {
                  setGroups((rows) =>
                    rows.map((row) =>
                      row.id === group.id
                        ? {
                            ...row,
                            feed: { items, next_cursor: nextCursor },
                          }
                        : row,
                    ),
                  );
                }}
              />
            )}
          </div>
        ))}

        <div className="flex justify-center pb-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="inline-flex items-center gap-1.5"
            onClick={() => createGroupModal.open()}
          >
            <AddIcon className="h-4 w-4" />
            Group
          </Button>
        </div>

        {statusMessage ? <p className="text-sm text-danger">{statusMessage}</p> : null}
      </div>

      <CreateWorkoutGroupModal
        isPresented={createGroupModal.isPresented}
        isClosing={createGroupModal.isClosing}
        onClose={createGroupModal.close}
        onCreated={(group) => {
          setGroups((previous) => [group, ...previous.filter((row) => row.id !== group.id)]);
        }}
      />

      <ManageWorkoutGroupModal
        isPresented={manageGroupModal.isPresented}
        isClosing={manageGroupModal.isClosing}
        onClose={manageGroupModal.close}
        group={managingGroup}
        currentUserId={currentUserId}
        onUpdated={(group) => {
          if (!managingGroup) {
            return;
          }
          replaceGroup(group, managingGroup.id);
          if (!group) {
            setManagingGroup(null);
          }
        }}
      />

      <AnimatedModal
        isPresented={photoModal.isPresented}
        isClosing={photoModal.isClosing}
        onClose={() => {
          photoModal.close({
            onClosed: () => setPhotoWorkout(null),
          });
        }}
        ariaLabel="Workout photo"
        title="Workout photo"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-3 px-4 pb-4 pt-1">
          {photoWorkout ? (
            <WorkoutPhotoShare
              workout={photoWorkout}
              onUpdated={(workout) => {
                setPhotoWorkout(workout);
                setMyWorkouts((previous) =>
                  previous.map((row) => (row.id === workout.id ? workout : row)),
                );
                setGroups((rows) =>
                  rows.map((group) => ({
                    ...group,
                    feed: {
                      ...group.feed,
                      items: group.feed.items.map((row) =>
                        row.id === workout.id ? workout : row,
                      ),
                    },
                  })),
                );
                if (activeWorkout?.id === workout.id) {
                  setActiveWorkout(workout);
                }
              }}
            />
          ) : null}
        </div>
      </AnimatedModal>

      <AnimatedModal
        isPresented={weightModal.isPresented}
        isClosing={weightModal.isClosing}
        onClose={weightModal.close}
        ariaLabel="Set workout weight"
        title="Your weight"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-3 px-4 pb-4 pt-1">
          <TextField
            label="Weight"
            type="number"
            inputMode="decimal"
            value={weightDraft}
            onChange={(event) => setWeightDraft(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={weightUnitDraft === "lbs" ? "primary" : "secondary"}
              onClick={() => setWeightUnitDraft("lbs")}
            >
              lbs
            </Button>
            <Button
              type="button"
              size="sm"
              variant={weightUnitDraft === "kg" ? "primary" : "secondary"}
              onClick={() => setWeightUnitDraft("kg")}
            >
              kg
            </Button>
          </div>
          <Button
            type="button"
            className="w-full"
            disabled={isSavingWeight}
            onClick={() => void onSaveWeight()}
          >
            {isSavingWeight ? "Saving…" : "Save"}
          </Button>
        </div>
      </AnimatedModal>
    </div>
  );
}
