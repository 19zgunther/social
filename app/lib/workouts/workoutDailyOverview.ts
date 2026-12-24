import { prisma } from "@/app/lib/prisma";
import { WORKOUT_EXERCISES, workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import type { WorkoutExerciseKind } from "@/app/types/interfaces";
import { parseWorkoutActivityData } from "@/app/lib/workouts/workoutHelpers";
import { generateDailyOverviewSuggestions } from "@/app/lib/workouts/suggestionsLlm";
import { generateDailyOverviewTitle } from "@/app/lib/workouts/titleLlm";
import type { WorkoutDailyOverview } from "@/app/types/interfaces";

export const DAILY_OVERVIEW_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const FALLBACK_TIMEZONE = "America/New_York";

export type WorkoutDailyFacts = {
  weekday: string;
  localDate: string;
  timezone: string;
  daysSinceLastWorkout: number | null;
  recentFocus: string | null;
  neglectedExercise: string | null;
  lastPrSummary: string | null;
  monthCompareSummary: string | null;
  promptSummary: string;
};

type OverviewRow = {
  id: string;
  title: string;
  suggestions: unknown;
  created_at: Date;
};

function resolveTimezone(timezone: string | undefined): string {
  const candidate = timezone?.trim();
  if (!candidate) {
    return FALLBACK_TIMEZONE;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

function localDateParts(now: Date, timezone: string): { weekday: string; localDate: string } {
  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: timezone,
  }).format(now);
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return { weekday, localDate };
}

function parseSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function serializeDailyOverview(row: OverviewRow): WorkoutDailyOverview {
  return {
    id: row.id,
    title: row.title,
    suggestions: parseSuggestions(row.suggestions),
    created_at: row.created_at.toISOString(),
  };
}

export async function loadLatestDailyOverview(
  userId: string,
): Promise<WorkoutDailyOverview | null> {
  const row = await prisma.workout_daily_overviews.findFirst({
    where: {
      user_id: userId,
      deleted_at: null,
    },
    orderBy: { created_at: "desc" },
    select: {
      id: true,
      title: true,
      suggestions: true,
      created_at: true,
    },
  });
  return row ? serializeDailyOverview(row) : null;
}

function daysBetween(later: Date, earlier: Date): number {
  return Math.max(0, Math.floor((later.getTime() - earlier.getTime()) / (24 * 60 * 60 * 1000)));
}

function setBestValue(
  kind: WorkoutExerciseKind,
  set: { reps?: number; weight_lbs?: number; distance_miles?: number },
): { value: number; label: string } | null {
  if (kind === "weighted" && typeof set.weight_lbs === "number") {
    return { value: set.weight_lbs, label: `${set.weight_lbs} lbs` };
  }
  if (kind === "bodyweight" && typeof set.reps === "number") {
    return { value: set.reps, label: `${set.reps} reps` };
  }
  if (kind === "endurance" && typeof set.distance_miles === "number") {
    return { value: set.distance_miles, label: `${set.distance_miles.toFixed(1)} mi` };
  }
  return null;
}

export async function buildWorkoutDailyFacts(input: {
  userId: string;
  timezone?: string;
  now?: Date;
}): Promise<WorkoutDailyFacts> {
  const now = input.now ?? new Date();
  const timezone = resolveTimezone(input.timezone);
  const { weekday, localDate } = localDateParts(now, timezone);
  const monthAgo = new Date(now);
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const twoMonthsAgo = new Date(now);
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);

  const workouts = await prisma.workouts.findMany({
    where: { user_id: input.userId },
    orderBy: { started_at: "desc" },
    take: 80,
    select: {
      started_at: true,
      title: true,
      session_type: true,
      activity_data: true,
    },
  });

  const lastWorkout = workouts[0] ?? null;
  const daysSinceLastWorkout = lastWorkout ? daysBetween(now, lastWorkout.started_at) : null;
  const chronological = [...workouts].reverse();

  const recentCounts = new Map<string, number>();
  const lastPerformed = new Map<string, Date>();
  const exerciseNames = new Map<string, string>();
  const prByExercise = new Map<
    string,
    { value: number; label: string; at: Date; previousValue: number | null }
  >();
  let monthWorkoutCount = 0;
  let prevMonthWorkoutCount = 0;
  let monthDistance = 0;
  let prevMonthDistance = 0;

  for (const workout of chronological) {
    const activity = parseWorkoutActivityData(workout.activity_data);
    if (workout.started_at >= monthAgo) {
      monthWorkoutCount += 1;
    } else if (workout.started_at >= twoMonthsAgo) {
      prevMonthWorkoutCount += 1;
    }

    for (const [exerciseId, entry] of Object.entries(activity)) {
      if (entry.sets.length === 0) {
        continue;
      }
      exerciseNames.set(exerciseId, entry.name);
      lastPerformed.set(exerciseId, workout.started_at);
      if (workout.started_at >= monthAgo) {
        recentCounts.set(exerciseId, (recentCounts.get(exerciseId) ?? 0) + entry.sets.length);
      }
      for (const set of entry.sets) {
        const best = setBestValue(entry.kind, set);
        if (entry.kind === "endurance" && "distance_miles" in set) {
          if (workout.started_at >= monthAgo) {
            monthDistance += set.distance_miles;
          } else if (workout.started_at >= twoMonthsAgo) {
            prevMonthDistance += set.distance_miles;
          }
        }
        if (!best) {
          continue;
        }
        const current = prByExercise.get(exerciseId);
        if (!current) {
          prByExercise.set(exerciseId, {
            value: best.value,
            label: best.label,
            at: workout.started_at,
            previousValue: null,
          });
        } else if (best.value > current.value) {
          prByExercise.set(exerciseId, {
            value: best.value,
            label: best.label,
            at: workout.started_at,
            previousValue: current.value,
          });
        }
      }
    }
  }

  const recentFocusIds = [...recentCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id]) => exerciseNames.get(id) ?? id);
  const recentFocus = recentFocusIds.length > 0 ? recentFocusIds.join(", ") : null;

  let neglectedExercise: string | null = null;
  let neglectedDays = -1;
  for (const exercise of WORKOUT_EXERCISES) {
    const last = lastPerformed.get(exercise.id);
    const days = last ? daysBetween(now, last) : 999;
    if (days > neglectedDays) {
      neglectedDays = days;
      neglectedExercise = exercise.name;
    }
  }
  if (neglectedDays < 7) {
    neglectedExercise = null;
  }

  let lastPrSummary: string | null = null;
  let latestPrAt = 0;
  for (const [exerciseId, pr] of prByExercise.entries()) {
    if (pr.at.getTime() >= latestPrAt) {
      latestPrAt = pr.at.getTime();
      const name = exerciseNames.get(exerciseId) ?? exerciseId;
      lastPrSummary = `Last PR was ${daysBetween(now, pr.at)} days ago for ${name} (${pr.label}).`;
    }
  }

  let monthCompareSummary: string | null = null;
  if (monthWorkoutCount > 0 || prevMonthWorkoutCount > 0) {
    monthCompareSummary = `This month: ${monthWorkoutCount} workouts vs ${prevMonthWorkoutCount} the month before; ${monthDistance.toFixed(1)} mi vs ${prevMonthDistance.toFixed(1)} mi.`;
  }
  for (const [exerciseId, pr] of prByExercise.entries()) {
    if (pr.previousValue && pr.previousValue > 0 && pr.value >= pr.previousValue * 2 && pr.at >= monthAgo) {
      const name = exerciseNames.get(exerciseId) ?? exerciseId;
      monthCompareSummary = `In the last month ${name} PR jumped from ${pr.previousValue} to ${pr.label}.`;
      break;
    }
  }

  const prLines = [...prByExercise.entries()].map(([exerciseId, pr]) => {
    const name = exerciseNames.get(exerciseId) ?? exerciseId;
    const days = daysBetween(now, pr.at);
    const prev = pr.previousValue !== null ? `, previous best ${pr.previousValue}` : "";
    return `${name}: PR ${pr.label} (${days} days ago${prev})`;
  });
  const lastLines = [...lastPerformed.entries()].map(([exerciseId, at]) => {
    const name = exerciseNames.get(exerciseId) ?? exerciseId;
    return `${name}: last done ${daysBetween(now, at)} days ago`;
  });
  const sessionLines = chronological
    .slice(-12)
    .reverse()
    .flatMap((workout) => {
      const label = workoutSessionTypeLabel(workout.session_type);
      const title = workout.title?.trim();
      if (!label && !title) {
        return [];
      }
      const days = daysBetween(now, workout.started_at);
      const bits = [
        label ?? "untyped session",
        title ? `"${title}"` : null,
        `${days} day${days === 1 ? "" : "s"} ago`,
      ].filter(Boolean);
      return [bits.join(" · ")];
    });
  const sessionTypeCounts = new Map<string, number>();
  for (const workout of workouts) {
    if (workout.started_at < monthAgo) {
      continue;
    }
    const label = workoutSessionTypeLabel(workout.session_type);
    if (!label) {
      continue;
    }
    sessionTypeCounts.set(label, (sessionTypeCounts.get(label) ?? 0) + 1);
  }
  const sessionTypeSummary =
    sessionTypeCounts.size > 0
      ? [...sessionTypeCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([label, count]) => `${label} x${count}`)
          .join(", ")
      : null;

  const promptSummary = [
    `Weekday: ${weekday}`,
    `Local date: ${localDate} (${timezone})`,
    daysSinceLastWorkout === null
      ? "No workouts logged yet."
      : `Days since last workout: ${daysSinceLastWorkout}`,
    `Workouts this month / previous month: ${monthWorkoutCount} / ${prevMonthWorkoutCount}`,
    `Distance this month / previous month: ${monthDistance.toFixed(1)} / ${prevMonthDistance.toFixed(1)} mi`,
    recentFocus ? `Recent focus: ${recentFocus}` : "Recent focus: none",
    sessionTypeSummary
      ? `Session types this month: ${sessionTypeSummary}`
      : "Session types this month: none labeled",
    sessionLines.length > 0
      ? `Recent labeled workouts:\n${sessionLines.join("\n")}`
      : "Recent labeled workouts: none",
    neglectedExercise
      ? `Most neglected catalog exercise: ${neglectedExercise} (${neglectedDays === 999 ? "never" : `${neglectedDays} days`})`
      : "No strongly neglected catalog exercise.",
    lastPrSummary ?? "No PRs yet.",
    monthCompareSummary ?? "Not enough history for a month comparison.",
    prLines.length > 0 ? `PRs:\n${prLines.join("\n")}` : "PRs: none",
    lastLines.length > 0 ? `Last performed:\n${lastLines.join("\n")}` : "Last performed: none",
  ].join("\n");

  return {
    weekday,
    localDate,
    timezone,
    daysSinceLastWorkout,
    recentFocus,
    neglectedExercise,
    lastPrSummary,
    monthCompareSummary,
    promptSummary,
  };
}

async function countLocalDayRows(userId: string, timezone: string, now: Date): Promise<number> {
  const { localDate } = localDateParts(now, timezone);
  const rows = await prisma.workout_daily_overviews.findMany({
    where: {
      user_id: userId,
      deleted_at: null,
      created_at: { gte: new Date(now.getTime() - 36 * 60 * 60 * 1000) },
    },
    select: { created_at: true },
  });
  return rows.filter((row) => localDateParts(row.created_at, timezone).localDate === localDate)
    .length;
}

export async function getOrCreateDailyOverview(input: {
  userId: string;
  username: string;
  timezone?: string;
}): Promise<{ overview: WorkoutDailyOverview; generated: boolean }> {
  const now = new Date();
  const timezone = resolveTimezone(input.timezone);
  const latest = await prisma.workout_daily_overviews.findFirst({
    where: {
      user_id: input.userId,
      deleted_at: null,
    },
    orderBy: { created_at: "desc" },
    select: {
      id: true,
      title: true,
      suggestions: true,
      created_at: true,
    },
  });

  if (latest && now.getTime() - latest.created_at.getTime() < DAILY_OVERVIEW_COOLDOWN_MS) {
    return { overview: serializeDailyOverview(latest), generated: false };
  }
  if ((await countLocalDayRows(input.userId, timezone, now)) >= 2 && latest) {
    return { overview: serializeDailyOverview(latest), generated: false };
  }

  const facts = await buildWorkoutDailyFacts({
    userId: input.userId,
    timezone,
    now,
  });
  const title = await generateDailyOverviewTitle({
    username: input.username,
    facts,
  });
  const suggestions = await generateDailyOverviewSuggestions({
    username: input.username,
    title,
    facts,
  });

  const raced = await prisma.workout_daily_overviews.findFirst({
    where: {
      user_id: input.userId,
      deleted_at: null,
    },
    orderBy: { created_at: "desc" },
    select: {
      id: true,
      title: true,
      suggestions: true,
      created_at: true,
    },
  });
  if (raced && now.getTime() - raced.created_at.getTime() < DAILY_OVERVIEW_COOLDOWN_MS) {
    return { overview: serializeDailyOverview(raced), generated: false };
  }

  const created = await prisma.workout_daily_overviews.create({
    data: {
      user_id: input.userId,
      title,
      suggestions,
    },
    select: {
      id: true,
      title: true,
      suggestions: true,
      created_at: true,
    },
  });
  return { overview: serializeDailyOverview(created), generated: true };
}
