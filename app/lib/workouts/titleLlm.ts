import {
  countWorkoutDays,
  daysSincePreviousWorkout,
  parseWorkoutActivityData,
  summarizeWorkoutTotals,
} from "@/app/lib/workouts/workoutHelpers";
import { END_MESSAGE_IDEAS } from "@/app/lib/workouts/notificationLlm";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import {
  formatActivityForPrompt,
  formatWorkoutSessionForPrompt,
  KEYWORDS_TO_USE,
  workoutChatCompletion,
} from "@/app/lib/workouts/workoutLlmShared";
import type { WorkoutActivityData } from "@/app/types/interfaces";
import type { WorkoutDailyFacts } from "@/app/lib/workouts/workoutDailyOverview";

const DAILY_TITLE_EXAMPLES = [
  "It's Tuesday my dude, and it's been a while since you did legs. GO FOR A RUN",
  "On this hump day let's hit your scrawny arms with something to remember",
  "Because it's Thirsty Thursday you need to drink some MUSCLE MILK and PUMP IRON",
  "Sunday Scaries? How about you scare your quads with some squats.",
];

function fallbackTitle(
  username: string,
  activity: WorkoutActivityData,
  sessionType?: string | null,
): string {
  const sessionLabel = workoutSessionTypeLabel(sessionType);
  if (sessionLabel) {
    return `${username}'s ${sessionLabel.toLowerCase()}`;
  }
  const totals = summarizeWorkoutTotals(activity);
  if (totals.totalLiftedLbs > 0) {
    return `${username} lifted ${Math.round(totals.totalLiftedLbs)} lbs`;
  }
  if (totals.totalDistanceMiles > 0) {
    return `${username} covered ${totals.totalDistanceMiles.toFixed(1)} mi`;
  }
  if (totals.setCount > 0) {
    return `${username} crushed ${totals.setCount} set${totals.setCount === 1 ? "" : "s"}`;
  }
  return `${username}'s workout`;
}

function fallbackDailyTitle(facts: WorkoutDailyFacts): string {
  if (facts.daysSinceLastWorkout === null) {
    return `It's ${facts.weekday} my dude. First workout energy. GO LIFT.`;
  }
  if (facts.daysSinceLastWorkout >= 3) {
    return `It's ${facts.weekday}, and it's been ${facts.daysSinceLastWorkout} days. Time to get big.`;
  }
  if (facts.neglectedExercise) {
    return `${facts.weekday} check: it's been a minute since ${facts.neglectedExercise}. Fix that.`;
  }
  return `Happy ${facts.weekday}. Pump some iron and collect the gainz.`;
}

export async function generateWorkoutTitle(input: {
  username: string;
  actorUserId: string;
  activity: WorkoutActivityData | unknown;
  sessionType?: string | null;
}): Promise<string> {
  const activity = parseWorkoutActivityData(input.activity);
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const totals = summarizeWorkoutTotals(activity);
  const [actorWeek, actorMonth, daysSinceLast] = await Promise.all([
    countWorkoutDays(input.actorUserId, weekAgo),
    countWorkoutDays(input.actorUserId, monthAgo),
    daysSincePreviousWorkout(input.actorUserId),
  ]);
  const daysSinceLastLabel =
    daysSinceLast === null ? "first workout ever" : `${daysSinceLast} days since last workout`;

  const prompt = [
    "Write a short workout title (not a push notification). Punchy, silly, like the end-workout ideas.",
    "These are supposed to be a bit comical and silly, and can be a bit mean-spirited for the joke.",
    "For example, if the user hasn't worked out in a while, poke fun at them for not working out in n days or being lazy and they need to get on the grind and such",
    `Username: ${input.username}`,
    `Example styles: ${END_MESSAGE_IDEAS.join(" | ")}`,
    `Optional keywords/phrases to weave in: ${KEYWORDS_TO_USE.join(", ")}`,
    `Totals: lifted=${Math.round(totals.totalLiftedLbs)} lbs, distance=${totals.totalDistanceMiles.toFixed(1)} mi`,
    formatWorkoutSessionForPrompt({ sessionType: input.sessionType }),
    `Full workout:\n${formatActivityForPrompt(activity)}`,
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    `Actor: ${daysSinceLastLabel}`,
    "Keep it under 60 characters. No quotes.",
  ].join("\n");

  const llm = await workoutChatCompletion({
    system:
      "You write short, punchy fitness notification copy. Reply with only the final message text, no quotes.",
    prompt,
    maxTokens: 80,
  });
  if (llm) {
    console.log("workout_title_generated", { username: input.username, title: llm, source: "llm" });
    return llm;
  }
  const fallback = fallbackTitle(input.username, activity, input.sessionType);
  console.log("workout_title_generated", {
    username: input.username,
    title: fallback,
    source: "fallback",
  });
  return fallback;
}

export async function generateDailyOverviewTitle(input: {
  username: string;
  facts: WorkoutDailyFacts;
}): Promise<string> {
  const prompt = [
    "Write one punchy daily workout overview title for this user.",
    "Silly, a bit mean-spirited for the joke, weekday-aware, and aimed at getting them to train today.",
    "If their recent workouts have session types (push day, running, leg day, etc), use that split when nudging what to do today.",
    "This is a title row, not a push notification and not a paragraph.",
    `Username: ${input.username}`,
    `Local weekday: ${input.facts.weekday}`,
    `Local date: ${input.facts.localDate}`,
    `Example titles: ${DAILY_TITLE_EXAMPLES.join(" | ")}`,
    `Optional keywords/phrases to weave in: ${KEYWORDS_TO_USE.join(", ")}`,
    `Facts:\n${input.facts.promptSummary}`,
    "Keep it under 110 characters. No quotes. One line only.",
  ].join("\n");

  const llm = await workoutChatCompletion({
    system:
      "You write short, funny gym pep-talk titles. Reply with only the title text, no quotes.",
    prompt,
    maxTokens: 80,
  });
  if (llm) {
    return llm.replace(/\s+/g, " ").trim();
  }
  return fallbackDailyTitle(input.facts);
}
