import { WORKOUT_EXERCISES } from "@/app/lib/workoutExercises";
import type { WorkoutDailyFacts } from "@/app/lib/workouts/workoutDailyOverview";
import {
  KEYWORDS_TO_USE,
  workoutChatCompletion,
} from "@/app/lib/workouts/workoutLlmShared";

const SUGGESTION_EXAMPLES = [
  "You've been hitting bench and curls lately",
  "Last PR was 12 days ago for squats at 225 lbs",
  "Need to balance with some running or legs",
  "In the last month you doubled your bench PR, but haven't gone on a run",
];

function parseSuggestionBullets(raw: string): string[] {
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.replace(/^[-*]\s*/, "").trim())
        .filter(Boolean)
        .slice(0, 4);
    }
  } catch {
    // Fall through to line parsing.
  }
  return trimmed
    .split("\n")
    .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter(Boolean)
    .slice(0, 4);
}

function fallbackSuggestions(facts: WorkoutDailyFacts): string[] {
  const bullets: string[] = [];
  if (facts.recentFocus) {
    bullets.push(`You've been hitting ${facts.recentFocus} lately.`);
  } else {
    bullets.push("No recent workouts logged yet. Today's a clean slate.");
  }
  if (facts.lastPrSummary) {
    bullets.push(facts.lastPrSummary);
  }
  if (facts.neglectedExercise) {
    bullets.push(`Balance it out with some ${facts.neglectedExercise}.`);
  } else {
    bullets.push("Pick one catalog lift and one cardio option and go.");
  }
  if (facts.monthCompareSummary) {
    bullets.push(facts.monthCompareSummary);
  }
  return bullets.slice(0, 4);
}

export async function generateDailyOverviewSuggestions(input: {
  username: string;
  title: string;
  facts: WorkoutDailyFacts;
}): Promise<string[]> {
  const catalog = WORKOUT_EXERCISES.map(
    (exercise) => `${exercise.name} (${exercise.kind})`,
  ).join(", ");

  const prompt = [
    "Write 2-4 short bullet points of real workout suggestions and basic metrics for this user.",
    "Use the provided facts. Do not invent PRs, dates, or numbers that are not in the facts.",
    "Suggestions can use the app catalog, and can also add extra ideas (legs, core, stretching, rest, a long walk) if that helps balance.",
    "If session types are labeled (push day, pull day, running, etc), use that history to suggest what to train next and to avoid repeating the same split blindly.",
    "Keep each bullet to one sentence. Mix a recent-habit note, a PR/metric note, and a concrete suggestion.",
    `Username: ${input.username}`,
    `Today's title: ${input.title}`,
    `App exercise catalog: ${catalog}`,
    `Example bullets: ${SUGGESTION_EXAMPLES.join(" | ")}`,
    `Optional keywords/phrases: ${KEYWORDS_TO_USE.join(", ")}`,
    `Facts:\n${input.facts.promptSummary}`,
    'Reply with a JSON array of 2-4 strings only. Example: ["...", "..."]',
  ].join("\n");

  const llm = await workoutChatCompletion({
    system:
      "You write concise workout coaching bullets from given facts. Reply with only a JSON array of strings.",
    prompt,
    maxTokens: 220,
    temperature: 0.7,
  });
  if (llm) {
    const bullets = parseSuggestionBullets(llm);
    if (bullets.length >= 2) {
      return bullets;
    }
  }
  return fallbackSuggestions(input.facts);
}
