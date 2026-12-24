import {
  countWorkoutDays,
  summarizeWorkoutTotals,
  workoutOverviewText,
} from "@/app/lib/workouts/workoutHelpers";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import {
  formatActivityForPrompt,
  formatWorkoutSessionForPrompt,
  KEYWORDS_TO_USE,
  workoutChatCompletion,
} from "@/app/lib/workouts/workoutLlmShared";
import type { WorkoutActivityData } from "@/app/types/interfaces";

const START_MESSAGE_IDEAS = [
  "<user> won't be <small/chubby/rotund> anymore.",
  "<user> is getting <big/huuuge/massive/hot/sexy/ripped/yoinked/skinny/trim/etc>",
  "<user> is pumping <iron/weights/tons>",
  "<user> is pumping <tons/lots> more than you",
  "<user> is lifting <big/heavy/massive/etc> today",
  "<user> is making themselves better",
  "<user> is fixing their depression NOW.",
  "<user> is getting their grind on. Why haven't you yet <today/this week/this month>?",
  "<user>'s working on their summer bod. Are you gonna start or have another slice of pizza?",
  "<user>'s working towards their goals.",
];

export const END_MESSAGE_IDEAS = [
  "<user> ran / biked / swam <n> <unit distance>",
  "<user> picked up and put down <n> lbs",
  "<user> pumped <n> lbs",
  "<user> yeeted <n> lbs of metal around",
  "<user> got strong. Are you gonna pick up the slack?",
  "<user> is killing it with <n> lbs pumped. Do you want to stay small?",
  "<user> just moved <n> lbs. Your couch called — it's lonely without you.",
  "<user> crushed <n> sets. Meanwhile you're crushing snacks.",
  "<user> ran <n> miles. Your excuses ran out weeks ago.",
  "<user> left it all in the gym. You left it all in the fridge.",
  "<user> deadlifted their feelings away. Have you tried that?",
  "<user> just outworked your whole week in one session.",
  "<user> hit <n> lbs. Touch grass? Nah. Touch iron.",
  "<user> finished strong. Your 'I'll start Monday' energy is showing.",
  "<user> benched more than your willpower.",
  "<user> put up <n> lbs. Put your phone down and join them.",
  "<user> sweat for gains. You sweat for nothing. Fix it.",
  "<user> just leveled up. You're still on the tutorial.",
];

function fallbackStartBody(username: string, sessionType?: string | null): string {
  const sessionLabel = workoutSessionTypeLabel(sessionType);
  if (sessionLabel) {
    return `${username} started ${sessionLabel.toLowerCase()}`;
  }
  const templates = [
    `${username} is getting big`,
    `${username} is pumping iron`,
    `${username} won't be small anymore`,
  ];
  return templates[Math.floor(Math.random() * templates.length)] ?? `${username} started a workout`;
}

function fallbackEndBody(
  username: string,
  activity: WorkoutActivityData,
  sessionType?: string | null,
): string {
  const sessionLabel = workoutSessionTypeLabel(sessionType);
  const totals = summarizeWorkoutTotals(activity);
  if (sessionLabel && totals.totalLiftedLbs <= 0 && totals.totalDistanceMiles <= 0) {
    return `${username} finished ${sessionLabel.toLowerCase()}`;
  }
  if (totals.totalLiftedLbs > 0) {
    const lbs = Math.round(totals.totalLiftedLbs);
    const templates = [
      `${username} pumped ${lbs} lbs`,
      `${username} yeeted ${lbs} lbs of metal around`,
      `${username} picked up and put down ${lbs} lbs`,
    ];
    return templates[Math.floor(Math.random() * templates.length)] ?? `${username} ended their workout`;
  }
  if (totals.totalDistanceMiles > 0) {
    const miles = totals.totalDistanceMiles.toFixed(1);
    const enduranceNames = Object.values(activity)
      .filter((entry) => entry.kind === "endurance")
      .map((entry) => entry.name.toLowerCase())
      .filter(Boolean);
    const verb = enduranceNames[0] ?? "moved";
    return `${username} ${verb} ${miles} mi`;
  }
  return `${username} got strong. Are you gonna pick up the slack?`;
}

export async function generateWorkoutStartNotification(input: {
  username: string;
  actorUserId: string;
  recipientUserId: string;
  title?: string | null;
  sessionType?: string | null;
}): Promise<string> {
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const [actorWeek, actorMonth, recipientWeek, recipientMonth] = await Promise.all([
    countWorkoutDays(input.actorUserId, weekAgo),
    countWorkoutDays(input.actorUserId, monthAgo),
    countWorkoutDays(input.recipientUserId, weekAgo),
    countWorkoutDays(input.recipientUserId, monthAgo),
  ]);

  const prompt = [
    "Write a short push notification body for another user about someone starting a workout.",
    `Username: ${input.username}`,
    `Example styles: ${START_MESSAGE_IDEAS.join(" | ")}`,
    `Optional keywords/phrases to weave in: ${KEYWORDS_TO_USE.join(", ")}`,
    formatWorkoutSessionForPrompt({
      title: input.title,
      sessionType: input.sessionType,
    }),
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    `Recipient workout days last week/month: ${recipientWeek}/${recipientMonth}`,
    "Keep it under 100 characters. Do not include the word Notification.",
  ].join("\n");

  const llm = await workoutChatCompletion({
    system:
      "You write short, punchy fitness notification copy. Reply with only the final message text, no quotes.",
    prompt,
    maxTokens: 80,
  });
  return llm ?? fallbackStartBody(input.username, input.sessionType);
}

export async function generateWorkoutEndNotification(input: {
  username: string;
  actorUserId: string;
  recipientUserId: string;
  activity: WorkoutActivityData;
  title?: string | null;
  sessionType?: string | null;
}): Promise<string> {
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const totals = summarizeWorkoutTotals(input.activity);
  const [actorWeek, actorMonth, recipientWeek, recipientMonth] = await Promise.all([
    countWorkoutDays(input.actorUserId, weekAgo),
    countWorkoutDays(input.actorUserId, monthAgo),
    countWorkoutDays(input.recipientUserId, weekAgo),
    countWorkoutDays(input.recipientUserId, monthAgo),
  ]);

  const prompt = [
    "Write a short push notification body for another user about someone ending a workout.",
    `Username: ${input.username}`,
    `Example styles: ${END_MESSAGE_IDEAS.join(" | ")}`,
    `Optional keywords/phrases to weave in: ${KEYWORDS_TO_USE.join(", ")}`,
    formatWorkoutSessionForPrompt({
      title: input.title,
      sessionType: input.sessionType,
    }),
    `Totals: lifted=${Math.round(totals.totalLiftedLbs)} lbs, distance=${totals.totalDistanceMiles.toFixed(1)} mi, overview=${workoutOverviewText(input.activity)}`,
    `Full workout:\n${formatActivityForPrompt(input.activity)}`,
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    `Recipient workout days last week/month: ${recipientWeek}/${recipientMonth}`,
    "Keep it under 120 characters. Do not include the word Notification.",
  ].join("\n");

  const llm = await workoutChatCompletion({
    system:
      "You write short, punchy fitness notification copy. Reply with only the final message text, no quotes.",
    prompt,
    maxTokens: 80,
  });
  return llm ?? fallbackEndBody(input.username, input.activity, input.sessionType);
}
