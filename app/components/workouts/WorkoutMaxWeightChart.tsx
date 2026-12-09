"use client";

import type { WorkoutStatPoint, WorkoutStatsRange } from "@/app/types/interfaces";

type WorkoutMaxWeightChartProps = {
  points: WorkoutStatPoint[];
  range?: WorkoutStatsRange;
  unitLabel?: string;
  emptyLabel?: string;
  height?: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_RANGE_MS = 7 * DAY_MS;

function rangeBounds(range: WorkoutStatsRange, now = new Date()): { startMs: number; endMs: number } {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range === "weekly") {
    start.setDate(start.getDate() - 7);
  } else if (range === "monthly") {
    start.setMonth(start.getMonth() - 1);
  } else if (range === "3monthly") {
    start.setMonth(start.getMonth() - 3);
  } else {
    start.setFullYear(start.getFullYear() - 1);
  }
  let startMs = start.getTime();
  const endMs = end.getTime();
  if (endMs - startMs < MIN_RANGE_MS) {
    startMs = endMs - MIN_RANGE_MS;
  }
  return { startMs, endMs };
}

function parsePointDateMs(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) {
    const parsed = Date.parse(date);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(year, month, day, 12, 0, 0, 0).getTime();
}

function formatAxisDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function WorkoutMaxWeightChart({
  points,
  range = "monthly",
  unitLabel = "lbs",
  emptyLabel = "No data yet",
  height = 160,
}: WorkoutMaxWeightChartProps) {
  const width = 320;
  const paddingLeft = 12;
  const paddingRight = 12;
  const paddingTop = 18;
  const paddingBottom = 28;

  if (points.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-dashed border-border bg-surface/40 text-sm text-muted"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const { startMs, endMs } = rangeBounds(range);
  const xSpan = Math.max(MIN_RANGE_MS, endMs - startMs);
  const innerWidth = width - paddingLeft - paddingRight;
  const innerHeight = height - paddingTop - paddingBottom;

  const plotted = points.flatMap((point) => {
    const dateMs = parsePointDateMs(point.date);
    if (dateMs === null) {
      return [];
    }
    if (dateMs < startMs || dateMs > endMs) {
      return [];
    }
    return [{ point, dateMs }];
  });

  if (plotted.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-dashed border-border bg-surface/40 text-sm text-muted"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const values = plotted.map((entry) => entry.point.value);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const valueSpan = Math.max(1, maxValue - minValue);

  const formatValue = (value: number): string => {
    if (unitLabel === "mi") {
      return `${value.toFixed(1)} ${unitLabel}`;
    }
    return `${Math.round(value)} ${unitLabel}`;
  };

  const coords = plotted.map((entry) => {
    const x = paddingLeft + ((entry.dateMs - startMs) / xSpan) * innerWidth;
    const y =
      paddingTop +
      innerHeight -
      ((entry.point.value - minValue) / valueSpan) * innerHeight;
    return { x, y, point: entry.point };
  });

  const path = coords
    .map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(1)} ${coord.y.toFixed(1)}`)
    .join(" ");

  const midMs = startMs + xSpan / 2;
  const xTicks = [
    { ms: startMs, anchor: "start" as const },
    { ms: midMs, anchor: "middle" as const },
    { ms: endMs, anchor: "end" as const },
  ];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full overflow-visible rounded-lg border border-border bg-surface"
      role="img"
      aria-label={`Stats over time (${unitLabel})`}
    >
      <line
        x1={paddingLeft}
        y1={height - paddingBottom}
        x2={width - paddingRight}
        y2={height - paddingBottom}
        stroke="var(--border)"
        strokeWidth="1"
      />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
      {coords.map((coord) => (
        <circle
          key={`${coord.point.date}-${coord.point.value}`}
          cx={coord.x}
          cy={coord.y}
          r={3.5}
          fill="var(--accent)"
        />
      ))}
      <text
        x={paddingLeft}
        y={paddingTop - 4}
        className="fill-[var(--muted)] text-[10px]"
      >
        {formatValue(maxValue)}
      </text>
      {xTicks.map((tick) => {
        const x = paddingLeft + ((tick.ms - startMs) / xSpan) * innerWidth;
        return (
          <text
            key={`${tick.ms}-${tick.anchor}`}
            x={x}
            y={height - 8}
            textAnchor={tick.anchor}
            className="fill-[var(--muted)] text-[10px]"
          >
            {formatAxisDate(tick.ms)}
          </text>
        );
      })}
    </svg>
  );
}
