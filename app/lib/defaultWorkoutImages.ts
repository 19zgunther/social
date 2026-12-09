import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { isSafeDefaultEventImageKey } from "@/app/lib/defaultEventImagesShared";

const DEFAULT_WORKOUT_IMAGES_DIR = path.join(process.cwd(), "app/defaultWorkoutImages");

let cachedKeys: string[] | null = null;

function pngPathForKey(key: string): string {
  return path.join(DEFAULT_WORKOUT_IMAGES_DIR, `${key}.png`);
}

function hashWorkoutId(workoutId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < workoutId.length; index += 1) {
    hash ^= workoutId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** All `.png` basenames in `app/defaultWorkoutImages` (no extension). */
export async function listDefaultWorkoutImageKeys(): Promise<string[]> {
  if (cachedKeys) {
    return cachedKeys;
  }
  const entries = await readdir(DEFAULT_WORKOUT_IMAGES_DIR);
  const keys = entries
    .filter((name) => name.toLowerCase().endsWith(".png"))
    .map((name) => name.slice(0, -".png".length))
    .filter((key) => isSafeDefaultEventImageKey(key))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  cachedKeys = keys;
  return keys;
}

export function pickDefaultWorkoutImageKeyFromList(
  workoutId: string,
  keys: string[],
): string | null {
  if (keys.length === 0) {
    return null;
  }
  return keys[hashWorkoutId(workoutId) % keys.length] ?? null;
}

export async function pickDefaultWorkoutImageKey(workoutId: string): Promise<string | null> {
  const keys = await listDefaultWorkoutImageKeys();
  return pickDefaultWorkoutImageKeyFromList(workoutId, keys);
}

export function defaultWorkoutImageUrl(key: string): string {
  return `/api/default-workout-images/${encodeURIComponent(key)}`;
}

export async function isDefaultWorkoutImageKey(key: string): Promise<boolean> {
  if (!isSafeDefaultEventImageKey(key)) {
    return false;
  }
  try {
    await access(pngPathForKey(key));
    return true;
  } catch {
    return false;
  }
}

export async function readDefaultWorkoutImageFile(
  key: string,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!(await isDefaultWorkoutImageKey(key))) {
    return null;
  }
  const buffer = await readFile(pngPathForKey(key));
  return { buffer, mimeType: "image/png" };
}
