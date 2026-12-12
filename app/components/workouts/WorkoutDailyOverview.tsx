"use client";

import { useEffect, useMemo, useState } from "react";
import Loader from "@/app/components/Loader";
import type { WorkoutDailyOverview as WorkoutDailyOverviewData } from "@/app/types/interfaces";

type WorkoutDailyOverviewProps = {
  overview: WorkoutDailyOverviewData | null;
  isGenerating: boolean;
};

const TYPEWRITER_MS = 85;
/** Survives tab switches in this JS session; cleared on a full app refresh. */
const typedOverviewIds = new Set<string>();
const typingProgress = {
  id: null as string | null,
  chars: 0,
};

function overviewPlainText(overview: WorkoutDailyOverviewData): string {
  return [overview.title, ...overview.suggestions].join("\n");
}

function nextWordEnd(text: string, from: number): number {
  if (from >= text.length) {
    return text.length;
  }
  let index = from;
  while (index < text.length && /\s/.test(text[index] ?? "")) {
    index += 1;
  }
  while (index < text.length && !/\s/.test(text[index] ?? "")) {
    index += 1;
  }
  if (text[index] === " ") {
    index += 1;
  }
  return index;
}

export default function WorkoutDailyOverview({
  overview,
  isGenerating,
}: WorkoutDailyOverviewProps) {
  const fullText = useMemo(
    () => (overview ? overviewPlainText(overview) : ""),
    [overview],
  );
  const [visibleChars, setVisibleChars] = useState(() => {
    if (!overview) {
      return 0;
    }
    if (typedOverviewIds.has(overview.id)) {
      return overviewPlainText(overview).length;
    }
    return typingProgress.id === overview.id ? typingProgress.chars : 0;
  });

  useEffect(() => {
    if (!overview) {
      setVisibleChars(0);
      return;
    }
    if (typedOverviewIds.has(overview.id)) {
      setVisibleChars(fullText.length);
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      typedOverviewIds.add(overview.id);
      typingProgress.id = overview.id;
      typingProgress.chars = fullText.length;
      setVisibleChars(fullText.length);
      return;
    }

    let nextCount = typingProgress.id === overview.id ? typingProgress.chars : 0;
    typingProgress.id = overview.id;
    typingProgress.chars = nextCount;
    setVisibleChars(nextCount);

    const timerId = window.setInterval(() => {
      nextCount = nextWordEnd(fullText, nextCount);
      typingProgress.chars = nextCount;
      setVisibleChars(nextCount);
      if (nextCount >= fullText.length) {
        typedOverviewIds.add(overview.id);
        window.clearInterval(timerId);
      }
    }, TYPEWRITER_MS);
    return () => window.clearInterval(timerId);
  }, [fullText, overview]);

  if (!overview && !isGenerating) {
    return null;
  }

  if (!overview) {
    return (
      <section className="flex min-h-10 items-center">
        <Loader scale={0.7} animateHeight={false} />
      </section>
    );
  }

  const typed = fullText.slice(0, visibleChars);
  const [typedTitle, ...typedSuggestions] = typed.split("\n");
  const showCaret = visibleChars < fullText.length;

  return (
    <section>
      <p className="text-sm font-semibold leading-snug text-foreground">
        {typedTitle}
        {showCaret && typedSuggestions.length === 0 ? (
          <span className="ml-0.5 inline-block h-3.5 w-px animate-pulse bg-foreground align-middle" />
        ) : null}
      </p>
      {typedSuggestions.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
          {typedSuggestions.map((suggestion, index) => {
            const isLast = index === typedSuggestions.length - 1;
            return (
              <li key={`${overview.id}-${index}`}>
                {suggestion}
                {showCaret && isLast ? (
                  <span className="ml-0.5 inline-block h-3 w-px animate-pulse bg-muted align-middle" />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
