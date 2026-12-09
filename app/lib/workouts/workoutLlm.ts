import OpenAI from "openai";
import { getWorkoutExercise } from "@/app/lib/workoutExercises";
import {
  countWorkoutDays,
  parseWorkoutActivityData,
  summarizeWorkoutTotals,
  workoutOverviewText,
} from "@/app/lib/workouts/workoutHelpers";
import type { WorkoutActivityData } from "@/app/types/interfaces";

const OPENAI_MODEL = "gpt-4o-mini";

const START_MESSAGE_IDEAS = [
  "<user> is getting big",
  "<user> won't be small anymore",
  "<user> is getting hot",
  "<user> is pumping iron",
  "<user> is making themselves better",
  "<user> is fixing their depression NOW.",
];

const END_MESSAGE_IDEAS = [
  "<user> ran / biked / swam <n> <unit distance>",
  "<user> picked up and put down <n> lbs",
  "<user> pumped <n> lbs",
  "<user> yeeted <n> lbs of metal around",
  "<user> got strong. Are you gonna pick up the slack?",
];

function fallbackStartBody(username: string): string {
  const templates = [
    `${username} is getting big`,
    `${username} is pumping iron`,
    `${username} won't be small anymore`,
  ];
  return templates[Math.floor(Math.random() * templates.length)] ?? `${username} started a workout`;
}

function fallbackEndBody(username: string, activity: WorkoutActivityData): string {
  const totals = summarizeWorkoutTotals(activity);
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
    const enduranceNames = Object.keys(activity)
      .map((id) => getWorkoutExercise(id)?.name.toLowerCase())
      .filter(Boolean);
    const verb = enduranceNames[0] ?? "moved";
    return `${username} ${verb} ${miles} mi`;
  }
  return `${username} got strong. Are you gonna pick up the slack?`;
}

function fallbackTitle(username: string, activity: WorkoutActivityData): string {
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

async function chatCompletion(prompt: string): Promise<string | null> {
  const apiKey = process.env.OPEN_AI_API_KEY?.trim();
  if (!apiKey) {
    console.error("workout_llm_missing_key", "OPEN_AI_API_KEY is not configured");
    return null;
  }
  try {
    const openai = new OpenAI({ apiKey });
    const completion = await openai.chat.completions.create({
      model: OPENAI_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You write short, punchy fitness notification copy. Reply with only the final message text, no quotes.",
        },
        { role: "user", content: prompt },
      ],
      max_tokens: 80,
      temperature: 0.9,
    });
    const text = completion.choices[0]?.message?.content?.trim();
    return text || null;
  } catch (error) {
    console.error("workout_llm_failed", error);
    return null;
  }
}

function formatActivityForPrompt(activity: WorkoutActivityData): string {
  const lines: string[] = [];
  for (const [exerciseId, sets] of Object.entries(activity)) {
    const exercise = getWorkoutExercise(exerciseId);
    lines.push(`${exercise?.name ?? exerciseId}: ${JSON.stringify(sets)}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(empty)";
}

export async function generateWorkoutStartNotification(input: {
  username: string;
  actorUserId: string;
  recipientUserId: string;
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
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    `Recipient workout days last week/month: ${recipientWeek}/${recipientMonth}`,
    "Keep it under 100 characters. Do not include the word Notification.",
  ].join("\n");

  const llm = await chatCompletion(prompt);
  return llm ?? fallbackStartBody(input.username);
}

export async function generateWorkoutEndNotification(input: {
  username: string;
  actorUserId: string;
  recipientUserId: string;
  activity: WorkoutActivityData;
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
    `Totals: lifted=${Math.round(totals.totalLiftedLbs)} lbs, distance=${totals.totalDistanceMiles.toFixed(1)} mi, overview=${workoutOverviewText(input.activity)}`,
    `Full workout:\n${formatActivityForPrompt(input.activity)}`,
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    `Recipient workout days last week/month: ${recipientWeek}/${recipientMonth}`,
    "Keep it under 120 characters. Do not include the word Notification.",
  ].join("\n");

  const llm = await chatCompletion(prompt);
  return llm ?? fallbackEndBody(input.username, input.activity);
}

export async function generateWorkoutTitle(input: {
  username: string;
  actorUserId: string;
  activity: WorkoutActivityData | unknown;
}): Promise<string> {
  const activity = parseWorkoutActivityData(input.activity);
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const totals = summarizeWorkoutTotals(activity);
  const [actorWeek, actorMonth] = await Promise.all([
    countWorkoutDays(input.actorUserId, weekAgo),
    countWorkoutDays(input.actorUserId, monthAgo),
  ]);

  const prompt = [
    "Write a short workout title (not a push notification). Punchy, like the end-workout ideas.",
    `Username: ${input.username}`,
    `Example styles: ${END_MESSAGE_IDEAS.join(" | ")}`,
    `Totals: lifted=${Math.round(totals.totalLiftedLbs)} lbs, distance=${totals.totalDistanceMiles.toFixed(1)} mi`,
    `Full workout:\n${formatActivityForPrompt(activity)}`,
    `Actor workout days last week/month: ${actorWeek}/${actorMonth}`,
    "Keep it under 60 characters. No quotes.",
  ].join("\n");

  const llm = await chatCompletion(prompt);
  if (llm) {
    console.log("workout_title_generated", { username: input.username, title: llm, source: "llm" });
    return llm;
  }
  const fallback = fallbackTitle(input.username, activity);
  console.log("workout_title_generated", {
    username: input.username,
    title: fallback,
    source: "fallback",
  });
  return fallback;
}
