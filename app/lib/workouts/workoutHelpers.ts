import { Prisma } from "@/app/generated/prisma/client";
import { getSignedMainBucketImageUrl } from "@/app/api/server_file_storage_utils";
import {
  defaultWorkoutImageUrl,
  listDefaultWorkoutImageKeys,
  pickDefaultWorkoutImageKeyFromList,
} from "@/app/lib/defaultWorkoutImages";
import { getWorkoutExercise } from "@/app/lib/workoutExercises";
import {
  estimateWorkoutCalories,
  weightToLbs,
} from "@/app/lib/workouts/workoutCalories";
import { prisma } from "@/app/lib/prisma";
import type {
  BodyweightSet,
  EnduranceSet,
  PostCommentNode,
  WorkoutActivityData,
  WorkoutActivityDay,
  WorkoutCard,
  WorkoutCommentsData,
  WorkoutGroupDetail,
  WorkoutGroupMember,
  WorkoutGroupSummary,
  WorkoutNotificationPreference,
  WorkoutStatPoint,
  WorkoutStatsMetric,
  WorkoutSet,
  WorkoutStatsRange,
  WorkoutStatsResponse,
  WeightedSet,
} from "@/app/types/interfaces";

export const WORKOUT_AUTO_END_MS = 12 * 60 * 60 * 1000;
export const WORKOUT_FEED_DEFAULT_LIMIT = 10;
export const WORKOUT_FEED_MAX_LIMIT = 30;

type WorkoutRow = {
  id: string;
  user_id: string;
  started_at: Date;
  ended_at: Date | null;
  title: string | null;
  activity_data: Prisma.JsonValue;
  photo_id: string | null;
  comments_data: Prisma.JsonValue;
  activity_updated_at: Date;
};

export const WORKOUT_CARD_SELECT = {
  id: true,
  user_id: true,
  started_at: true,
  ended_at: true,
  title: true,
  activity_data: true,
  photo_id: true,
  comments_data: true,
  activity_updated_at: true,
} as const;

export function parseWorkoutCommentsData(raw: unknown): WorkoutCommentsData {
  if (!isRecord(raw)) {
    return {};
  }
  const result: WorkoutCommentsData = {};
  if (isRecord(raw.likes)) {
    const likes: Record<string, boolean> = {};
    for (const [userId, value] of Object.entries(raw.likes)) {
      if (value === true) {
        likes[userId] = true;
      }
    }
    if (Object.keys(likes).length > 0) {
      result.likes = likes;
    }
  }
  if (isRecord(raw.comments)) {
    const comments: Record<string, PostCommentNode> = {};
    for (const [key, nodeRaw] of Object.entries(raw.comments)) {
      const node = parseCommentNode(nodeRaw);
      if (node) {
        comments[key] = node;
      }
    }
    if (Object.keys(comments).length > 0) {
      result.comments = comments;
    }
  }
  return result;
}

function parseCommentNode(raw: unknown): PostCommentNode | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (typeof raw.username !== "string" || typeof raw.user_id !== "string" || typeof raw.text !== "string") {
    return null;
  }
  const replies: Record<string, PostCommentNode> = {};
  if (isRecord(raw.replies)) {
    for (const [key, child] of Object.entries(raw.replies)) {
      const parsed = parseCommentNode(child);
      if (parsed) {
        replies[key] = parsed;
      }
    }
  }
  return {
    username: raw.username,
    user_id: raw.user_id,
    text: raw.text,
    replies,
    ...(raw.deleted === true ? { deleted: true } : {}),
  };
}

export async function canViewerAccessWorkout(input: {
  viewerUserId: string;
  workoutUserId: string;
}): Promise<boolean> {
  if (input.viewerUserId === input.workoutUserId) {
    return true;
  }

  const shared = await prisma.workout_group_memberships.findFirst({
    where: {
      user_id: input.viewerUserId,
      accepted: true,
      workout_groups: {
        workout_group_memberships: {
          some: {
            user_id: input.workoutUserId,
            accepted: true,
          },
        },
      },
    },
    select: { id: true },
  });
  return Boolean(shared);
}

type UserLite = {
  id: string;
  username: string;
  profile_image_id: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

function normalizeBodyweightSet(raw: unknown): BodyweightSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const reps = asFiniteNumber(raw.reps);
  if (reps === null || reps < 0) {
    return null;
  }
  return { reps };
}

function normalizeWeightedSet(raw: unknown): WeightedSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const weightLbs = asFiniteNumber(raw.weight_lbs);
  const reps = asFiniteNumber(raw.reps);
  if (weightLbs === null || weightLbs < 0 || reps === null || reps < 0) {
    return null;
  }
  return { weight_lbs: weightLbs, reps };
}

function normalizeEnduranceSet(raw: unknown): EnduranceSet | null {
  if (!isRecord(raw)) {
    return null;
  }
  const durationSeconds = asFiniteNumber(raw.duration_seconds);
  const distanceMiles = asFiniteNumber(raw.distance_miles);
  if (
    durationSeconds === null ||
    durationSeconds < 0 ||
    distanceMiles === null ||
    distanceMiles < 0
  ) {
    return null;
  }
  return { duration_seconds: durationSeconds, distance_miles: distanceMiles };
}

export function parseWorkoutActivityData(raw: unknown): WorkoutActivityData {
  if (!isRecord(raw)) {
    return {};
  }
  const result: WorkoutActivityData = {};
  for (const [exerciseId, setsRaw] of Object.entries(raw)) {
    const exercise = getWorkoutExercise(exerciseId);
    if (!exercise || !Array.isArray(setsRaw)) {
      continue;
    }
    const sets: WorkoutSet[] = [];
    for (const setRaw of setsRaw) {
      if (exercise.kind === "bodyweight") {
        const set = normalizeBodyweightSet(setRaw);
        if (set) {
          sets.push(set);
        }
      } else if (exercise.kind === "weighted") {
        const set = normalizeWeightedSet(setRaw);
        if (set) {
          sets.push(set);
        }
      } else {
        const set = normalizeEnduranceSet(setRaw);
        if (set) {
          sets.push(set);
        }
      }
    }
    // Keep empty arrays so an exercise can be added before any sets are logged.
    result[exerciseId] = sets;
  }
  return result;
}

export function activityDataToJson(activity: WorkoutActivityData): Prisma.InputJsonValue {
  return activity as unknown as Prisma.InputJsonValue;
}

export function workoutHasLoggedSets(activity: WorkoutActivityData): boolean {
  return Object.values(activity).some((sets) => sets.length > 0);
}

export function summarizeWorkoutTotals(activity: WorkoutActivityData): {
  totalLiftedLbs: number;
  totalDistanceMiles: number;
  totalDurationSeconds: number;
  exerciseCount: number;
  setCount: number;
} {
  let totalLiftedLbs = 0;
  let totalDistanceMiles = 0;
  let totalDurationSeconds = 0;
  let setCount = 0;
  const exerciseIds = Object.keys(activity);
  for (const exerciseId of exerciseIds) {
    const exercise = getWorkoutExercise(exerciseId);
    const sets = activity[exerciseId] ?? [];
    setCount += sets.length;
    if (!exercise) {
      continue;
    }
    for (const set of sets) {
      if (exercise.kind === "weighted" && "weight_lbs" in set && "reps" in set) {
        totalLiftedLbs += set.weight_lbs * set.reps;
      } else if (exercise.kind === "endurance" && "distance_miles" in set) {
        totalDistanceMiles += set.distance_miles;
        totalDurationSeconds += set.duration_seconds;
      }
    }
  }
  return {
    totalLiftedLbs,
    totalDistanceMiles,
    totalDurationSeconds,
    exerciseCount: exerciseIds.length,
    setCount,
  };
}

export function workoutOverviewText(activity: WorkoutActivityData): string {
  const totals = summarizeWorkoutTotals(activity);
  const parts: string[] = [];
  if (totals.exerciseCount > 0) {
    parts.push(
      `${totals.exerciseCount} exercise${totals.exerciseCount === 1 ? "" : "s"}`,
    );
  }
  if (totals.setCount > 0) {
    parts.push(`${totals.setCount} set${totals.setCount === 1 ? "" : "s"}`);
  }
  if (totals.totalLiftedLbs > 0) {
    parts.push(`${Math.round(totals.totalLiftedLbs)} lbs lifted`);
  }
  if (totals.totalDistanceMiles > 0) {
    parts.push(`${totals.totalDistanceMiles.toFixed(1)} mi`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No exercises yet";
}

export function isWorkoutStaleOpen(workout: {
  ended_at: Date | null;
  activity_updated_at: Date;
  started_at: Date;
}, now = new Date()): boolean {
  if (workout.ended_at) {
    return false;
  }
  const anchor = workout.activity_updated_at ?? workout.started_at;
  return now.getTime() - anchor.getTime() >= WORKOUT_AUTO_END_MS;
}

export async function autoEndStaleWorkoutsForUser(userId: string, now = new Date()): Promise<void> {
  const openWorkouts = await prisma.workouts.findMany({
    where: {
      user_id: userId,
      ended_at: null,
    },
    select: {
      id: true,
      started_at: true,
      activity_updated_at: true,
      ended_at: true,
      activity_data: true,
    },
  });
  const stale = openWorkouts.filter((workout) => isWorkoutStaleOpen(workout, now));
  if (stale.length === 0) {
    return;
  }
  for (const workout of stale) {
    const activity = parseWorkoutActivityData(workout.activity_data);
    if (!workoutHasLoggedSets(activity)) {
      await prisma.workouts.delete({ where: { id: workout.id } });
      continue;
    }
    await prisma.workouts.update({
      where: { id: workout.id },
      data: {
        ended_at: workout.activity_updated_at ?? workout.started_at,
      },
    });
  }
}

async function signProfileUrls(users: UserLite[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  await Promise.all(
    users.map(async (user) => {
      if (!user.profile_image_id) {
        map.set(user.id, null);
        return;
      }
      try {
        const url = await getSignedMainBucketImageUrl({
          userId: user.id,
          imageId: user.profile_image_id,
        });
        map.set(user.id, url);
      } catch (error) {
        console.error("workout_profile_image_sign_failed", user.id, error);
        map.set(user.id, null);
      }
    }),
  );
  return map;
}

async function signPhotoUrls(
  rows: Array<{ user_id: string; photo_id: string | null }>,
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  await Promise.all(
    rows.map(async (row) => {
      if (!row.photo_id) {
        map.set(row.photo_id ?? `${row.user_id}:null`, null);
        return;
      }
      const key = row.photo_id;
      if (map.has(key)) {
        return;
      }
      try {
        const url = await getSignedMainBucketImageUrl({
          userId: row.user_id,
          imageId: row.photo_id,
        });
        map.set(key, url);
      } catch (error) {
        console.error("workout_photo_sign_failed", row.photo_id, error);
        map.set(key, null);
      }
    }),
  );
  return map;
}

async function loadWorkoutWeightsLbs(
  userIds: string[],
): Promise<Map<string, number | null>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, number | null>();
  for (const userId of unique) {
    map.set(userId, null);
  }
  if (unique.length === 0) {
    return map;
  }
  const rows = await prisma.user_workout_profiles.findMany({
    where: { user_id: { in: unique } },
    select: { user_id: true, weight: true, weight_unit: true },
  });
  for (const row of rows) {
    map.set(row.user_id, weightToLbs(row.weight, row.weight_unit));
  }
  return map;
}

export async function loadUserWorkoutProfile(userId: string): Promise<{
  weight: number | null;
  weight_unit: "lbs" | "kg";
}> {
  const row = await prisma.user_workout_profiles.findUnique({
    where: { user_id: userId },
    select: { weight: true, weight_unit: true },
  });
  if (!row) {
    return { weight: null, weight_unit: "lbs" };
  }
  return {
    weight: row.weight,
    weight_unit: row.weight_unit === "kg" ? "kg" : "lbs",
  };
}

export async function serializeWorkoutCards(
  rows: WorkoutRow[],
  usersById: Map<string, UserLite>,
): Promise<WorkoutCard[]> {
  const profileUrls = await signProfileUrls([...usersById.values()]);
  const photoUrls = await signPhotoUrls(rows);
  const weightsLbs = await loadWorkoutWeightsLbs(rows.map((row) => row.user_id));
  const now = Date.now();
  const stockPhotoKeys = await listDefaultWorkoutImageKeys();
  return rows.map((row) => {
    const user = usersById.get(row.user_id);
    const endedAt = row.ended_at;
    const isActive = !endedAt;
    const stockKey = row.photo_id
      ? null
      : pickDefaultWorkoutImageKeyFromList(row.id, stockPhotoKeys);
    const photoUrl = row.photo_id
      ? photoUrls.get(row.photo_id) ?? null
      : stockKey
        ? defaultWorkoutImageUrl(stockKey)
        : null;
    const activity = parseWorkoutActivityData(row.activity_data);
    return {
      id: row.id,
      user_id: row.user_id,
      username: user?.username ?? "unknown",
      profile_image_id: user?.profile_image_id ?? null,
      profile_image_url: profileUrls.get(row.user_id) ?? null,
      started_at: row.started_at.toISOString(),
      ended_at: endedAt ? endedAt.toISOString() : null,
      title: row.title,
      activity_data: activity,
      photo_id: row.photo_id,
      photo_url: photoUrl,
      comments_data: parseWorkoutCommentsData(row.comments_data),
      activity_updated_at: row.activity_updated_at.toISOString(),
      is_active: isActive && now - row.activity_updated_at.getTime() < WORKOUT_AUTO_END_MS,
      calories_burned: estimateWorkoutCalories(activity, weightsLbs.get(row.user_id) ?? null),
    };
  });
}

export function encodeWorkoutCursor(startedAt: Date, id: string): string {
  return `${startedAt.toISOString()}|${id}`;
}

export function decodeWorkoutCursor(
  cursor: string | null | undefined,
): { startedAt: Date; id: string } | null {
  if (!cursor) {
    return null;
  }
  const separator = cursor.indexOf("|");
  if (separator <= 0) {
    return null;
  }
  const startedAtRaw = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1).trim();
  const startedAt = new Date(startedAtRaw);
  if (!id || Number.isNaN(startedAt.getTime())) {
    return null;
  }
  return { startedAt, id };
}

export function clampFeedLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return WORKOUT_FEED_DEFAULT_LIMIT;
  }
  return Math.min(WORKOUT_FEED_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function rangeStartDate(range: WorkoutStatsRange, now = new Date()): Date {
  const start = new Date(now);
  if (range === "weekly") {
    start.setDate(start.getDate() - 7);
  } else if (range === "monthly") {
    start.setMonth(start.getMonth() - 1);
  } else if (range === "3monthly") {
    start.setMonth(start.getMonth() - 3);
  } else {
    start.setFullYear(start.getFullYear() - 1);
  }
  return start;
}

export async function buildWorkoutStats(input: {
  userId: string;
  exerciseId: string;
  range: WorkoutStatsRange;
}): Promise<WorkoutStatsResponse> {
  const now = new Date();
  const monthAgo = new Date(now);
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const rangeStart = rangeStartDate(input.range, now);

  const recentWorkouts = await prisma.workouts.findMany({
    where: {
      user_id: input.userId,
      started_at: { gte: monthAgo },
    },
    select: { activity_data: true },
  });

  let exercisesPastMonth = 0;
  for (const workout of recentWorkouts) {
    const activity = parseWorkoutActivityData(workout.activity_data);
    for (const sets of Object.values(activity)) {
      if (sets.length > 0) {
        exercisesPastMonth += 1;
      }
    }
  }

  const seriesWorkouts = await prisma.workouts.findMany({
    where: {
      user_id: input.userId,
      started_at: { gte: rangeStart },
    },
    orderBy: { started_at: "asc" },
    select: {
      started_at: true,
      activity_data: true,
    },
  });

  const exercise = getWorkoutExercise(input.exerciseId);
  const metric: WorkoutStatsMetric =
    exercise?.kind === "endurance"
      ? "max_distance_miles"
      : exercise?.kind === "bodyweight"
        ? "max_reps"
        : "max_weight_lbs";
  const unitLabel =
    metric === "max_distance_miles" ? "mi" : metric === "max_reps" ? "reps" : "lbs";

  const series: WorkoutStatPoint[] = [];
  for (const workout of seriesWorkouts) {
    const activity = parseWorkoutActivityData(workout.activity_data);
    const sets = activity[input.exerciseId] ?? [];
    if (sets.length === 0) {
      continue;
    }
    let best = 0;
    for (const set of sets) {
      if (metric === "max_weight_lbs" && "weight_lbs" in set) {
        best = Math.max(best, set.weight_lbs);
      } else if (metric === "max_reps" && "reps" in set) {
        best = Math.max(best, set.reps);
      } else if (metric === "max_distance_miles" && "distance_miles" in set) {
        best = Math.max(best, set.distance_miles);
      }
    }
    if (best > 0) {
      series.push({
        date: workout.started_at.toISOString().slice(0, 10),
        value: best,
      });
    }
  }

  return {
    exercises_past_month: exercisesPastMonth,
    series,
    metric,
    unit_label: unitLabel,
    exercise_id: input.exerciseId,
    range: input.range,
  };
}

export async function buildWorkoutActivityDays(
  userId: string,
  now = new Date(),
): Promise<WorkoutActivityDay[]> {
  const start = new Date(now);
  start.setUTCMonth(start.getUTCMonth() - 3);
  start.setUTCHours(0, 0, 0, 0);

  const workouts = await prisma.workouts.findMany({
    where: {
      user_id: userId,
      started_at: { gte: start },
    },
    select: { started_at: true },
  });

  const counts = new Map<string, number>();
  for (const workout of workouts) {
    const date = workout.started_at.toISOString().slice(0, 10);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, workout_count]) => ({ date, workout_count }));
}

export async function countWorkoutDays(userId: string, since: Date): Promise<number> {
  const workouts = await prisma.workouts.findMany({
    where: {
      user_id: userId,
      started_at: { gte: since },
    },
    select: { started_at: true },
  });
  const days = new Set(workouts.map((workout) => workout.started_at.toISOString().slice(0, 10)));
  return days.size;
}

/** Days since the workout before the most recent one (null if this is their first). */
export async function daysSincePreviousWorkout(userId: string): Promise<number | null> {
  const workouts = await prisma.workouts.findMany({
    where: { user_id: userId },
    orderBy: { started_at: "desc" },
    take: 2,
    select: { started_at: true },
  });
  const previous = workouts[1];
  if (!previous) {
    return null;
  }
  return Math.floor((Date.now() - previous.started_at.getTime()) / (1000 * 60 * 60 * 24));
}

export async function loadUsersByIds(userIds: string[]): Promise<Map<string, UserLite>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, UserLite>();
  if (unique.length === 0) {
    return map;
  }
  const users = await prisma.users.findMany({
    where: { id: { in: unique } },
    select: {
      id: true,
      username: true,
      profile_image_id: true,
    },
  });
  for (const user of users) {
    map.set(user.id, user);
  }
  return map;
}

export async function listWorkoutsPage(input: {
  userIds: string[];
  cursor?: string | null;
  limit?: number;
}): Promise<{ rows: WorkoutRow[]; nextCursor: string | null }> {
  const limit = clampFeedLimit(input.limit);
  const decoded = decodeWorkoutCursor(input.cursor);
  const rows = await prisma.workouts.findMany({
    where: {
      user_id: { in: input.userIds },
      ...(decoded
        ? {
            OR: [
              { started_at: { lt: decoded.startedAt } },
              {
                started_at: decoded.startedAt,
                id: { lt: decoded.id },
              },
            ],
          }
        : {}),
    },
    orderBy: [{ started_at: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: WORKOUT_CARD_SELECT,
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeWorkoutCursor(last.started_at, last.id) : null;
  return { rows: page, nextCursor };
}

type MembershipRow = {
  id: string;
  workout_group_id: string;
  user_id: string;
  invited_by: string;
  invited_at: Date;
  accepted: boolean | null;
  accepted_at: Date | null;
  notification_preference: string;
};

function parseNotificationPreference(value: string): WorkoutNotificationPreference {
  if (value === "off" || value === "few" || value === "all") {
    return value;
  }
  return "all";
}

export async function buildGroupDetail(
  groupId: string,
  viewerId: string,
): Promise<WorkoutGroupDetail | null> {
  const group = await prisma.workout_groups.findFirst({
    where: { id: groupId },
    select: {
      id: true,
      name: true,
      created_by: true,
      created_at: true,
      workout_group_memberships: {
        select: {
          id: true,
          workout_group_id: true,
          user_id: true,
          invited_by: true,
          invited_at: true,
          accepted: true,
          accepted_at: true,
          notification_preference: true,
        },
      },
    },
  });
  if (!group) {
    return null;
  }

  const memberships = group.workout_group_memberships as MembershipRow[];
  const viewerMembership = memberships.find((row) => row.user_id === viewerId);
  if (!viewerMembership) {
    return null;
  }

  const usersById = await loadUsersByIds(memberships.map((row) => row.user_id));
  const profileUrls = await signProfileUrls([...usersById.values()]);
  const acceptedMembers = memberships.filter((row) => row.accepted === true);
  const acceptedUserIds = acceptedMembers.map((row) => row.user_id);
  const feedPage =
    acceptedUserIds.length > 0
      ? await listWorkoutsPage({ userIds: acceptedUserIds, limit: WORKOUT_FEED_DEFAULT_LIMIT })
      : { rows: [], nextCursor: null };
  const feedCards = await serializeWorkoutCards(feedPage.rows, usersById);

  const members: WorkoutGroupMember[] = memberships.map((row) => {
    const user = usersById.get(row.user_id);
    return {
      user_id: row.user_id,
      username: user?.username ?? "unknown",
      profile_image_id: user?.profile_image_id ?? null,
      profile_image_url: profileUrls.get(row.user_id) ?? null,
      accepted: row.accepted,
      accepted_at: row.accepted_at ? row.accepted_at.toISOString() : null,
      invited_by: row.invited_by,
      invited_at: row.invited_at.toISOString(),
      notification_preference: parseNotificationPreference(row.notification_preference),
      is_owner: row.user_id === group.created_by,
    };
  });

  return {
    id: group.id,
    name: group.name,
    created_by: group.created_by,
    created_at: group.created_at.toISOString(),
    is_owner: group.created_by === viewerId,
    member_count: acceptedMembers.length,
    pending_invite: viewerMembership.accepted !== true,
    notification_preference: parseNotificationPreference(viewerMembership.notification_preference),
    feed: {
      items: feedCards,
      next_cursor: feedPage.nextCursor,
    },
    members,
  };
}

export async function buildGroupSummariesForUser(
  userId: string,
): Promise<{ groups: WorkoutGroupSummary[]; pending_invites: WorkoutGroupSummary[] }> {
  const memberships = await prisma.workout_group_memberships.findMany({
    where: { user_id: userId },
    select: {
      workout_group_id: true,
      accepted: true,
      notification_preference: true,
      workout_groups: {
        select: {
          id: true,
          name: true,
          created_by: true,
          created_at: true,
        },
      },
    },
  });

  const summaries: WorkoutGroupSummary[] = [];
  for (const membership of memberships) {
    const group = membership.workout_groups;
    const acceptedMemberRows = await prisma.workout_group_memberships.findMany({
      where: {
        workout_group_id: group.id,
        accepted: true,
      },
      select: { user_id: true },
    });
    const acceptedUserIds = acceptedMemberRows.map((row) => row.user_id);
    const usersById = await loadUsersByIds(acceptedUserIds);
    const feedPage =
      membership.accepted === true && acceptedUserIds.length > 0
        ? await listWorkoutsPage({ userIds: acceptedUserIds, limit: WORKOUT_FEED_DEFAULT_LIMIT })
        : { rows: [], nextCursor: null };
    const feedCards = await serializeWorkoutCards(feedPage.rows, usersById);
    summaries.push({
      id: group.id,
      name: group.name,
      created_by: group.created_by,
      created_at: group.created_at.toISOString(),
      is_owner: group.created_by === userId,
      member_count: acceptedMemberRows.length,
      pending_invite: membership.accepted !== true,
      notification_preference: parseNotificationPreference(membership.notification_preference),
      feed: {
        items: feedCards,
        next_cursor: feedPage.nextCursor,
      },
    });
  }

  return {
    groups: summaries.filter((group) => !group.pending_invite),
    pending_invites: summaries.filter((group) => group.pending_invite),
  };
}

export async function getAcceptedFriendIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.friends.findMany({
    where: {
      accepted: true,
      OR: [{ requesting_user: userId }, { other_user: userId }],
    },
    select: {
      requesting_user: true,
      other_user: true,
    },
  });
  const ids = new Set<string>();
  for (const row of rows) {
    ids.add(row.requesting_user === userId ? row.other_user : row.requesting_user);
  }
  return ids;
}
