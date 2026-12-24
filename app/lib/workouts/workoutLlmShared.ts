import OpenAI from "openai";
import { workoutSessionTypeLabel } from "@/app/lib/workoutExercises";
import type { WorkoutActivityData } from "@/app/types/interfaces";

export const OPENAI_MODEL = "gpt-4o-mini";

export const KEYWORDS_TO_USE = [
  "big",
  "huuuge",
  "massive",
  "hot",
  "sexy",
  "ripped",
  "yoinked",
  "skinny",
  "trim",
  "strong",
  "fit",
  "gainz",
  "gains",
  "bonking",
  "fighting demons",
  "swole",
  "whey protein",
  "Wheymen",
  "Reps4Jesus",
  "Marilyn MonSwole",
  "Lift of the Dead",
  "Biclops",
  "Quadzilla",
  "Mt. Bicepius",
  "Traptimus Prime",
  "Swolezilla",
  "Mr. Big",
  "Lady Macbuff",
  "SUPERSET",
  "Swole Team 6",
  "LIGHTWEIGHT BABY",
  "Witness the Fitness",
  "Donald Pump",
  "Swolebraham Lincoln",
  "George Push",
  "BarRacked Obama",
  "Strong F. Kennedy",
  "Tyrannosaurus Flex",
  "Gaindhi",
  "Notre Gainz University",
  "Jacked Sabbath",
  "Shred Zeppelin",
  "Bisaac Newton",
  "Empire Lifts Back",
  "Father forgive me for these gains I am about to receive",
  "Gaindalf The Whey",
  "Brodo Bagains",
  "Legolats",
  "Gainli",
  "Broromir",
  "Samwise Gaingee",
  "Benchedikt Cumberbench",
  "Welcome to Biami",
  "Oh sorry couldn't see you over my Pump",
  "don't spot me watch me",
  "I'm a world renowned masstrophysicist",
  "time to hit chest like King Kong with angina",
];

export async function workoutChatCompletion(input: {
  system: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
}): Promise<string | null> {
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
        { role: "system", content: input.system },
        { role: "user", content: input.prompt },
      ],
      max_tokens: input.maxTokens,
      temperature: input.temperature ?? 0.9,
    });
    const text = completion.choices[0]?.message?.content?.trim();
    return text || null;
  } catch (error) {
    console.error("workout_llm_failed", error);
    return null;
  }
}

export function formatActivityForPrompt(activity: WorkoutActivityData): string {
  const lines: string[] = [];
  for (const [exerciseId, entry] of Object.entries(activity)) {
    lines.push(`${entry.name || exerciseId}: ${JSON.stringify(entry.sets)}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(empty)";
}

export function formatWorkoutSessionForPrompt(input: {
  title?: string | null;
  sessionType?: string | null;
}): string {
  const sessionLabel = workoutSessionTypeLabel(input.sessionType);
  const title = input.title?.trim();
  return [
    sessionLabel ? `Session type: ${sessionLabel}` : "Session type: not specified",
    title ? `Workout title: ${title}` : "Workout title: none yet",
    "Use the session type and title as strong signals for tone, jokes, and what they trained.",
  ].join("\n");
}
