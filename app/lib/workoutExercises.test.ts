import { describe, expect, it } from "vitest";
import {
  activityDataToStorage,
  normalizeWorkoutTitle,
  parseWorkoutActivityData,
  parseWorkoutSessionType,
  workoutSessionTypeLabel,
} from "@/app/lib/workoutExercises";

describe("parseWorkoutActivityData", () => {
  it("upgrades legacy catalog arrays into named entries", () => {
    expect(
      parseWorkoutActivityData({
        bench_press: [{ weight_lbs: 135, reps: 8 }],
        running: [{ duration_seconds: 1800, distance_miles: 3.1 }],
      }),
    ).toEqual({
      bench_press: {
        name: "Bench Press",
        kind: "weighted",
        sets: [{ weight_lbs: 135, reps: 8 }],
      },
      running: {
        name: "Running",
        kind: "endurance",
        sets: [{ duration_seconds: 1800, distance_miles: 3.1 }],
      },
    });
  });

  it("keeps custom exercises with an explicit name and kind", () => {
    expect(
      parseWorkoutActivityData({
        "11111111-1111-4111-8111-111111111111": {
          name: "Cable Fly",
          kind: "weighted",
          sets: [{ weight_lbs: 40, reps: 12 }],
        },
      }),
    ).toEqual({
      "11111111-1111-4111-8111-111111111111": {
        name: "Cable Fly",
        kind: "weighted",
        sets: [{ weight_lbs: 40, reps: 12 }],
      },
    });
  });

  it("drops unknown legacy keys", () => {
    expect(
      parseWorkoutActivityData({
        mystery_lift: [{ reps: 10 }],
      }),
    ).toEqual({});
  });
});

describe("activityDataToStorage", () => {
  it("writes catalog exercises as set arrays and custom exercises as entries", () => {
    expect(
      activityDataToStorage({
        bench_press: {
          name: "Bench Press",
          kind: "weighted",
          sets: [{ weight_lbs: 135, reps: 8 }],
        },
        "11111111-1111-4111-8111-111111111111": {
          name: "Cable Fly",
          kind: "weighted",
          sets: [{ weight_lbs: 40, reps: 12 }],
        },
      }),
    ).toEqual({
      bench_press: [{ weight_lbs: 135, reps: 8 }],
      "11111111-1111-4111-8111-111111111111": {
        name: "Cable Fly",
        kind: "weighted",
        sets: [{ weight_lbs: 40, reps: 12 }],
      },
    });
  });
});

describe("workout session metadata", () => {
  it("accepts known session types and labels them", () => {
    expect(parseWorkoutSessionType("push_day")).toBe("push_day");
    expect(workoutSessionTypeLabel("push_day")).toBe("Push day");
    expect(parseWorkoutSessionType("not_a_type")).toBeNull();
  });

  it("normalizes custom titles", () => {
    expect(normalizeWorkoutTitle("  Chest   day  ")).toBe("Chest day");
    expect(normalizeWorkoutTitle("   ")).toBeNull();
  });
});
