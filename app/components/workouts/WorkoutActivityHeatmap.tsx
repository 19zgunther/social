"use client";

import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";
import type { WorkoutActivityDay } from "@/app/types/interfaces";

type WorkoutActivityHeatmapProps = {
  days: WorkoutActivityDay[];
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const LEGEND_CELL_PX = 11;

function utcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return utcDateString(date);
}

function heatmapCellColor(count: number): string {
  if (count <= 0) {
    return "#000000";
  }
  if (count === 1) {
    return "color-mix(in srgb, var(--accent) 50%, black)";
  }
  if (count === 2) {
    return "color-mix(in srgb, var(--accent) 66.667%, black)";
  }
  if (count === 3) {
    return "color-mix(in srgb, var(--accent) 75%, black)";
  }
  if (count === 4) {
    return "var(--accent)";
  }
  const whitePct = Math.min(60, (count - 4) * 10);
  return `color-mix(in srgb, white ${whitePct}%, var(--accent))`;
}

function formatDayTitle(dateStr: string, count: number): string {
  const date = new Date(`${dateStr}T12:00:00.000Z`);
  const label = date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (count <= 0) {
    return `${label}: no workouts`;
  }
  return `${label}: ${count} workout${count === 1 ? "" : "s"}`;
}

function monthShortLabel(dateStr: string): string {
  return new Date(`${dateStr}T12:00:00.000Z`).toLocaleDateString(undefined, {
    month: "short",
    timeZone: "UTC",
  });
}

export default function WorkoutActivityHeatmap({ days }: WorkoutActivityHeatmapProps) {
  const countsByDate = new Map(days.map((day) => [day.date, day.workout_count]));
  const today = utcDateString(new Date());
  const rangeStartDate = new Date();
  rangeStartDate.setUTCMonth(rangeStartDate.getUTCMonth() - 3);
  const rangeStart = utcDateString(rangeStartDate);
  const gridStart = addUtcDays(rangeStart, -new Date(`${rangeStart}T00:00:00.000Z`).getUTCDay());
  const todayDow = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  const gridEnd = addUtcDays(today, 6 - todayDow);

  const weeks: string[][] = [];
  for (let cursor = gridStart; cursor <= gridEnd; cursor = addUtcDays(cursor, 7)) {
    const week: string[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      week.push(addUtcDays(cursor, offset));
    }
    weeks.push(week);
  }

  const monthSpans: { key: string; label: string; span: number }[] = [];
  for (const week of weeks) {
    const firstInRange = week.find((date) => date >= rangeStart && date <= today) ?? week[0]!;
    const monthKey = firstInRange.slice(0, 7);
    const last = monthSpans[monthSpans.length - 1];
    if (last && last.key === monthKey) {
      last.span += 1;
    } else {
      monthSpans.push({
        key: monthKey,
        label: monthShortLabel(firstInRange),
        span: 1,
      });
    }
  }

  const legendCounts = [0, 1, 2, 3, 4, 5];

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">Activity</h2>
      <div
        className={`${DONT_SWIPE_TABS_CLASSNAME} w-full rounded-lg border border-border bg-surface px-3 py-3`}
      >
        <div
          className="grid w-full gap-x-1 gap-y-1"
          style={{
            gridTemplateColumns: `2.25rem repeat(${weeks.length}, minmax(0, 1fr))`,
          }}
        >
          <span />
          {monthSpans.map((month) => (
            <span
              key={month.key}
              className="overflow-visible whitespace-nowrap text-[11px] leading-none text-muted"
              style={{ gridColumn: `span ${month.span}` }}
            >
              {month.label}
            </span>
          ))}
          {WEEKDAY_LABELS.map((label, rowIndex) => (
            <span
              key={label}
              className="flex items-center text-[10px] leading-none text-muted"
              style={{ gridColumn: 1, gridRow: rowIndex + 2 }}
            >
              {label}
            </span>
          ))}
          {weeks.map((week, weekIndex) =>
            week.map((date, rowIndex) => {
              const inRange = date >= rangeStart && date <= today;
              const count = inRange ? (countsByDate.get(date) ?? 0) : 0;
              return (
                <span
                  key={date}
                  title={inRange ? formatDayTitle(date, count) : undefined}
                  className="aspect-square w-full rounded-[3px]"
                  style={{
                    gridColumn: weekIndex + 2,
                    gridRow: rowIndex + 2,
                    background: inRange ? heatmapCellColor(count) : "transparent",
                  }}
                />
              );
            }),
          )}
        </div>
      </div>
      <div className="flex items-center justify-end gap-1 text-[10px] text-muted">
        <span>Less</span>
        {legendCounts.map((count) => (
          <span
            key={count}
            className="block rounded-[2px]"
            style={{
              width: LEGEND_CELL_PX,
              height: LEGEND_CELL_PX,
              background: heatmapCellColor(count),
            }}
          />
        ))}
        <span>More</span>
      </div>
    </section>
  );
}
