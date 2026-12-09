"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  type TouchEvent,
} from "react";
import type { AppTab } from "@/app/components/utils";

export const DONT_SWIPE_TABS_CLASSNAME = "dont-swipe-tabs";

export const TAB_SLIDE_MS = 380;
export const TAB_SLIDE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export const EDGE_SWIPE_START_THRESHOLD = 1 / 3;
export const EDGE_SWIPE_FINISH_THRESHOLD = 0.45;
/** Ignore tiny jitter before deciding horizontal vs vertical. */
const EDGE_SWIPE_AXIS_LOCK_PX = 10;

/** Horizontal order for slide direction. Nested tabs sit just after their parent. */
const TAB_SLIDE_ORDER: Record<AppTab, number> = {
  feed: 0,
  messages: 1,
  thread: 1.5,
  thread_settings: 1.6,
  thread_event: 1.7,
  events: 2,
  workouts: 3,
  profile: 4,
  profile_settings: 4.5,
  other_user_profile: 4.6,
  feedback: 5,
};

type SlideDirection = 1 | -1;

/**
 * One motion model for cover, uncover, edge-drag, and nested override dismiss.
 * progress 0 = resting on `from` (uncover/override) / settled on `to` (cover).
 * progress 1 = `from` fully off-screen (uncover/override) / `to` fully off-screen (cover start).
 * override: slides only the active tab (no neighbor peek), then runs swipeBackOverride.
 */
type Motion = {
  from: AppTab;
  to: AppTab;
  mode: "cover" | "uncover" | "override";
  direction: SlideDirection;
  progress: number;
  /** When true, transform uses CSS transition (programmatic or settle). */
  animate: boolean;
};

export type GoToTabOptions = {
  mode?: "cover" | "uncover";
  immediate?: boolean;
  onSettled?: () => void;
};

export type TabNeighbors = {
  forward: AppTab | null;
  back: AppTab | null;
};

function slideDirection(from: AppTab, to: AppTab): SlideDirection {
  return TAB_SLIDE_ORDER[to] >= TAB_SLIDE_ORDER[from] ? 1 : -1;
}

/** Register a temporary edge-swipe back handler (e.g. nested panes). */
export function useSwipeBackOverride(
  swipeBackOverrideRef: MutableRefObject<(() => void) | null>,
  onBack: () => void,
  active: boolean,
) {
  useEffect(() => {
    if (!active) {
      return;
    }
    swipeBackOverrideRef.current = onBack;
    return () => {
      if (swipeBackOverrideRef.current === onBack) {
        swipeBackOverrideRef.current = null;
      }
    };
  }, [active, onBack, swipeBackOverrideRef]);
}

/**
 * Local left-edge horizontal dismiss (for overlays / portaled panes outside tab motion).
 * Drag reveals whatever sits underneath the dismissible layer.
 */
export function useEdgeSwipeDismiss({
  onDismiss,
  enabled,
}: {
  onDismiss: () => void;
  enabled: boolean;
}) {
  const [progress, setProgress] = useState(0);
  const [animating, setAnimating] = useState(false);
  const draggingRef = useRef(false);
  const pendingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const widthRef = useRef(1);
  const progressRef = useRef(0);
  const settleTimeoutRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const clearSettleTimeout = useCallback(() => {
    if (settleTimeoutRef.current !== null) {
      window.clearTimeout(settleTimeoutRef.current);
      settleTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => clearSettleTimeout(), [clearSettleTimeout]);

  useEffect(() => {
    if (enabled) {
      return;
    }
    draggingRef.current = false;
    pendingRef.current = false;
    clearSettleTimeout();
    // Keep off-screen settle if dismiss already completed; unmount should follow.
    if (progressRef.current >= 1) {
      return;
    }
    progressRef.current = 0;
    setProgress(0);
    setAnimating(false);
  }, [clearSettleTimeout, enabled]);

  const finish = useCallback(
    (nextProgress: number) => {
      if (!draggingRef.current) {
        return;
      }
      draggingRef.current = false;
      const complete = nextProgress >= EDGE_SWIPE_FINISH_THRESHOLD;
      const target = complete ? 1 : 0;
      progressRef.current = target;
      setAnimating(true);
      setProgress(target);
      clearSettleTimeout();
      settleTimeoutRef.current = window.setTimeout(() => {
        settleTimeoutRef.current = null;
        if (complete) {
          // Leave the layer off-screen; caller unmounts — don't snap progress back to 0 first.
          onDismissRef.current();
          return;
        }
        setAnimating(false);
        progressRef.current = 0;
        setProgress(0);
      }, TAB_SLIDE_MS);
    },
    [clearSettleTimeout],
  );

  const onTouchStart = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (!enabled || animating) {
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const fromLeft = touch.clientX - rect.left;
      if (fromLeft > rect.width * EDGE_SWIPE_START_THRESHOLD) {
        return;
      }
      // Wait for axis lock on move — don't steal vertical scroll yet.
      pendingRef.current = true;
      draggingRef.current = false;
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      widthRef.current = Math.max(rect.width, 1);
      progressRef.current = 0;
      setAnimating(false);
      setProgress(0);
    },
    [animating, enabled],
  );

  const onTouchMove = useCallback((event: TouchEvent<HTMLElement>) => {
    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    if (pendingRef.current && !draggingRef.current) {
      const dx = touch.clientX - startXRef.current;
      const dy = touch.clientY - startYRef.current;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX < EDGE_SWIPE_AXIS_LOCK_PX && absY < EDGE_SWIPE_AXIS_LOCK_PX) {
        return;
      }
      // Vertical intent — abandon edge dismiss so feed/list scroll stays smooth.
      if (absY > absX) {
        pendingRef.current = false;
        return;
      }
      pendingRef.current = false;
      draggingRef.current = true;
    }

    if (!draggingRef.current) {
      return;
    }
    const raw = (touch.clientX - startXRef.current) / widthRef.current;
    const next = raw <= 0 ? 0 : raw >= 1 ? 1 + (raw - 1) * 0.12 : raw;
    progressRef.current = next;
    setProgress(next);
  }, []);

  const onTouchEnd = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (pendingRef.current && !draggingRef.current) {
        pendingRef.current = false;
        return;
      }
      if (!draggingRef.current) {
        return;
      }
      const touch = event.changedTouches[0];
      const touchDL = touch ? touch.clientX - startXRef.current : 0;
      finish(Math.max(0, Math.min(1, touchDL / widthRef.current)));
    },
    [finish],
  );

  const onTouchCancel = useCallback(() => {
    if (pendingRef.current && !draggingRef.current) {
      pendingRef.current = false;
      return;
    }
    if (!draggingRef.current) {
      return;
    }
    finish(0);
  }, [finish]);

  const style: CSSProperties | undefined =
    progress > 0
      ? {
          transform: `translate3d(${progress * 100}%, 0, 0)`,
          transition: animating
            ? `transform ${TAB_SLIDE_MS}ms ${TAB_SLIDE_EASING}`
            : "none",
          willChange: "transform",
        }
      : undefined;

  return {
    progress,
    animating,
    style,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel,
  };
}

/**
 * Unified tab motion: programmatic cover/uncover + edge-swipe, one progress value.
 */
export function useTabNavigation({
  activeTab,
  setActiveTab,
  neighbors,
  onEdgeBack,
  onEdgeForward,
  swipeBackOverrideRef,
}: {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  neighbors: TabNeighbors;
  onEdgeBack: () => void;
  onEdgeForward?: () => void;
  swipeBackOverrideRef?: MutableRefObject<(() => void) | null>;
}) {
  const [motion, setMotion] = useState<Motion | null>(null);

  const timeoutRef = useRef<number | null>(null);
  const settleCallbackRef = useRef<(() => void) | null>(null);
  const activeTabRef = useRef(activeTab);
  const motionRef = useRef(motion);
  const neighborsRef = useRef(neighbors);
  const onEdgeBackRef = useRef(onEdgeBack);
  const onEdgeForwardRef = useRef(onEdgeForward);
  const swipeBackOverrideRefInternal = useRef(swipeBackOverrideRef);
  swipeBackOverrideRefInternal.current = swipeBackOverrideRef;

  const swipeStartXRef = useRef(0);
  const swipeStartYRef = useRef(0);
  const draggingRef = useRef(false);
  const pendingSwipeRef = useRef<{
    direction: SlideDirection;
    mode: "uncover" | "override";
    from: AppTab;
    to: AppTab;
  } | null>(null);
  const dragDirectionRef = useRef<SlideDirection>(1);

  activeTabRef.current = activeTab;
  motionRef.current = motion;
  neighborsRef.current = neighbors;
  onEdgeBackRef.current = onEdgeBack;
  onEdgeForwardRef.current = onEdgeForward;

  const clearTimeoutRef = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimeoutRef();
    };
  }, [clearTimeoutRef]);

  const goToTab = useCallback(
    (next: AppTab, options?: GoToTabOptions) => {
      const from = activeTabRef.current;
      if (next === from && !motionRef.current) {
        options?.onSettled?.();
        return;
      }

      if (options?.immediate || from === next) {
        clearTimeoutRef();
        setMotion(null);
        setActiveTab(next);
        options?.onSettled?.();
        return;
      }

      const mode = options?.mode ?? "cover";
      const direction: SlideDirection =
        mode === "uncover" ? 1 : slideDirection(from, next);

      clearTimeoutRef();
      draggingRef.current = false;
      pendingSwipeRef.current = null;

      if (mode === "uncover") {
        setMotion({
          from,
          to: next,
          mode,
          direction,
          progress: 0,
          animate: true,
        });
        window.requestAnimationFrame(() => {
          setMotion((previous) =>
            previous?.mode === "uncover" ? { ...previous, progress: 1 } : previous,
          );
        });
        timeoutRef.current = window.setTimeout(() => {
          setActiveTab(next);
          setMotion(null);
          timeoutRef.current = null;
          options?.onSettled?.();
        }, TAB_SLIDE_MS);
        return;
      }

      setActiveTab(next);
      setMotion({
        from,
        to: next,
        mode,
        direction,
        progress: 1,
        animate: false,
      });
      settleCallbackRef.current = options?.onSettled ?? null;
    },
    [clearTimeoutRef, setActiveTab],
  );

  // Cover: mount off-screen, then CSS-transition progress 1 → 0.
  useLayoutEffect(() => {
    if (!motion || motion.mode !== "cover" || motion.animate || motion.progress !== 1) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        setMotion((previous) =>
          previous?.mode === "cover"
            ? { ...previous, animate: true, progress: 0 }
            : previous,
        );
      });
    });
    timeoutRef.current = window.setTimeout(() => {
      setMotion(null);
      timeoutRef.current = null;
      const settled = settleCallbackRef.current;
      settleCallbackRef.current = null;
      settled?.();
    }, TAB_SLIDE_MS);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [motion]);

  const onTouchStart = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (draggingRef.current || motionRef.current) {
        return;
      }
      pendingSwipeRef.current = null;
      const touch = event.touches[0];
      if (!touch) {
        return;
      }

      let node = event.target as HTMLElement | null;
      while (node && !node.classList?.contains(DONT_SWIPE_TABS_CLASSNAME)) {
        node = node.parentElement;
      }
      if (node) {
        return;
      }

      const parentRect = event.currentTarget.getBoundingClientRect();
      const fromLeft = touch.clientX - parentRect.left;
      const fromRight = parentRect.right - touch.clientX;
      const w = parentRect.width;
      const { forward, back } = neighborsRef.current;
      const from = activeTabRef.current;
      const hasOverride = Boolean(swipeBackOverrideRefInternal.current?.current);

      // Record a pending edge swipe; commit only after axis lock confirms horizontal intent.
      if (fromLeft <= w * EDGE_SWIPE_START_THRESHOLD) {
        if (hasOverride) {
          swipeStartXRef.current = touch.clientX;
          swipeStartYRef.current = touch.clientY;
          pendingSwipeRef.current = {
            direction: 1,
            mode: "override",
            from,
            to: from,
          };
          return;
        }
        if (back) {
          swipeStartXRef.current = touch.clientX;
          swipeStartYRef.current = touch.clientY;
          pendingSwipeRef.current = {
            direction: 1,
            mode: "uncover",
            from,
            to: back,
          };
          return;
        }
      }

      if (forward && onEdgeForwardRef.current && fromRight <= w * EDGE_SWIPE_START_THRESHOLD) {
        swipeStartXRef.current = touch.clientX;
        swipeStartYRef.current = touch.clientY;
        pendingSwipeRef.current = {
          direction: -1,
          mode: "uncover",
          from,
          to: forward,
        };
      }
    },
    [],
  );

  const onTouchMove = useCallback((event: TouchEvent<HTMLElement>) => {
    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    const pending = pendingSwipeRef.current;
    if (pending && !draggingRef.current) {
      const dx = touch.clientX - swipeStartXRef.current;
      const dy = touch.clientY - swipeStartYRef.current;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX < EDGE_SWIPE_AXIS_LOCK_PX && absY < EDGE_SWIPE_AXIS_LOCK_PX) {
        return;
      }
      // Vertical scroll wins — drop the pending edge swipe.
      if (absY > absX) {
        pendingSwipeRef.current = null;
        return;
      }
      pendingSwipeRef.current = null;
      draggingRef.current = true;
      dragDirectionRef.current = pending.direction;
      setMotion({
        from: pending.from,
        to: pending.to,
        mode: pending.mode,
        direction: pending.direction,
        progress: 0,
        animate: false,
      });
    }

    if (!draggingRef.current) {
      return;
    }
    const w = event.currentTarget.getBoundingClientRect().width;
    const touchDL = touch.clientX - swipeStartXRef.current;
    const raw = dragDirectionRef.current * touchDL / w;
    const progress = raw <= 0 ? 0 : raw >= 1 ? 1 + (raw - 1) * 0.12 : raw;
    setMotion((previous) =>
      previous && !previous.animate ? { ...previous, progress } : previous,
    );
  }, []);

  const finishDrag = useCallback(
    (progress: number) => {
      const current = motionRef.current;
      if (!current || current.animate) {
        draggingRef.current = false;
        pendingSwipeRef.current = null;
        return;
      }

      const complete = progress >= EDGE_SWIPE_FINISH_THRESHOLD;
      draggingRef.current = false;
      pendingSwipeRef.current = null;

      if (complete && current.mode === "override") {
        // Slide only this tab off (no neighbor), then swap nested content and reset in place.
        setMotion({ ...current, animate: true, progress: 1 });
        clearTimeoutRef();
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          onEdgeBackRef.current();
          setMotion(null);
        }, TAB_SLIDE_MS);
        return;
      }

      const target = complete ? 1 : 0;
      setMotion({ ...current, animate: true, progress: target });

      clearTimeoutRef();
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        if (complete) {
          setMotion(null);
          if (current.direction === 1) {
            onEdgeBackRef.current();
          } else {
            onEdgeForwardRef.current?.();
          }
        } else {
          setMotion(null);
        }
      }, TAB_SLIDE_MS);
    },
    [clearTimeoutRef],
  );

  const onTouchEnd = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (pendingSwipeRef.current && !draggingRef.current) {
        pendingSwipeRef.current = null;
        return;
      }
      if (!draggingRef.current) {
        return;
      }
      const touch = event.changedTouches[0];
      const w = event.currentTarget.getBoundingClientRect().width;
      const touchDL = touch ? touch.clientX - swipeStartXRef.current : 0;
      const progress = Math.max(
        0,
        Math.min(1, (dragDirectionRef.current * touchDL) / w),
      );
      finishDrag(progress);
    },
    [finishDrag],
  );

  const onTouchCancel = useCallback(() => {
    if (pendingSwipeRef.current && !draggingRef.current) {
      pendingSwipeRef.current = null;
      return;
    }
    if (!draggingRef.current) {
      return;
    }
    finishDrag(0);
  }, [finishDrag]);

  const getTabStyle = useCallback(
    (tab: AppTab): CSSProperties => {
      const { forward, back } = neighbors;
      const isActive = tab === activeTab;
      const inMotion = Boolean(
        motion && (tab === motion.from || tab === motion.to),
      );
      const isPeekNeighbor =
        !motion && (tab === back || tab === forward);

      if (!isActive && !inMotion && !isPeekNeighbor) {
        return { display: "none" };
      }

      if (motion) {
        const transition = motion.animate
          ? `transform ${TAB_SLIDE_MS}ms ${TAB_SLIDE_EASING}`
          : undefined;
        const offset = motion.direction * motion.progress * 100;

        if (motion.mode === "override") {
          if (tab === motion.from) {
            return {
              zIndex: 1000,
              display: "block",
              transform: `translate3d(${offset}%, 0, 0)`,
              transition,
              willChange: "transform",
            };
          }
          return { display: "none" };
        }

        if (motion.mode === "cover") {
          if (tab === motion.to) {
            return {
              zIndex: 1000,
              transform: `translate3d(${offset}%, 0, 0)`,
              transition,
              willChange: "transform",
            };
          }
          if (tab === motion.from) {
            return { zIndex: 998, display: "block" };
          }
        } else {
          if (tab === motion.from) {
            return {
              zIndex: 1000,
              display: "block",
              transform: `translate3d(${offset}%, 0, 0)`,
              transition,
              willChange: "transform",
            };
          }
          if (tab === motion.to) {
            return { zIndex: 998, display: "block" };
          }
        }
      }

      if (isActive) {
        return { zIndex: 1000 };
      }
      return { zIndex: 998 };
    },
    [activeTab, motion, neighbors],
  );

  return {
    goToTab,
    getTabStyle,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel,
  };
}
