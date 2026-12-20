"use client";

import { useEffect, useRef, useState } from "react";
import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";

const DEBUG = "[DragNumberPicker]";
/** Pixels of vertical drag per step. */
const PX_PER_STEP = 12;

type DragNumberPickerProps = {
  min: number;
  step: number;
  value: number;
  onChange: (next: number) => void;
  label: string;
  unit?: string;
  decimals?: number;
};

function roundToStep(value: number, min: number, step: number): number {
  const steps = Math.max(0, Math.round((value - min) / step));
  const next = min + steps * step;
  return Number(next.toFixed(6));
}

function formatPickerValue(value: number, decimals: number | undefined): string {
  if (typeof decimals === "number") {
    return value.toFixed(decimals);
  }
  return String(value);
}

/**
 * Inline value control: press and drag vertically on the chip to change the number.
 * No portal / overlay — the chip itself is the drag surface.
 */
export default function DragNumberPicker({
  min,
  step,
  value,
  onChange,
  label,
  unit,
  decimals,
}: DragNumberPickerProps) {
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const displayValue = dragValue ?? value;

  const rootRef = useRef<HTMLButtonElement | null>(null);
  const minRef = useRef(min);
  const stepRef = useRef(step);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startValue: number;
  } | null>(null);

  useEffect(() => {
    minRef.current = min;
    stepRef.current = step;
  }, [min, step]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    const emit = (nextRaw: number, reason: string) => {
      const next = roundToStep(nextRaw, minRef.current, stepRef.current);
      setDragValue(next);
      if (next !== valueRef.current) {
        console.log(DEBUG, "onChange", { label, next, reason });
        onChangeRef.current(next);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startValue: valueRef.current,
      };
      setDragging(true);
      console.log(DEBUG, "pointerdown", {
        label,
        pointerId: event.pointerId,
        startY: event.clientY,
        value: valueRef.current,
      });
      try {
        root.setPointerCapture(event.pointerId);
      } catch (error) {
        console.warn(DEBUG, "setPointerCapture failed", error);
      }
      event.preventDefault();
      event.stopPropagation();
    };

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const deltaY = drag.startY - event.clientY;
      const steps = Math.round(deltaY / PX_PER_STEP);
      emit(drag.startValue + steps * stepRef.current, "pointermove");
      event.preventDefault();
    };

    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const deltaY = drag.startY - event.clientY;
      const steps = Math.round(deltaY / PX_PER_STEP);
      const next = drag.startValue + steps * stepRef.current;
      console.log(DEBUG, "pointerup", {
        label,
        deltaY,
        steps,
        next,
      });
      emit(next, "pointerup");
      dragRef.current = null;
      setDragValue(null);
      setDragging(false);
      if (root.hasPointerCapture(event.pointerId)) {
        root.releasePointerCapture(event.pointerId);
      }
    };

    root.addEventListener("pointerdown", onPointerDown, { passive: false });
    root.addEventListener("pointermove", onPointerMove, { passive: false });
    root.addEventListener("pointerup", onPointerUp);
    root.addEventListener("pointercancel", onPointerUp);

    console.log(DEBUG, "listeners attached", { label });

    return () => {
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointercancel", onPointerUp);
    };
  }, [label]);

  return (
    <button
      ref={rootRef}
      type="button"
      aria-label={label}
      className={`${DONT_SWIPE_TABS_CLASSNAME} inline-flex w-full cursor-ns-resize touch-none select-none items-baseline justify-center gap-1 rounded-lg border px-1.5 py-2 ${
        dragging
          ? "border-accent bg-accent/15 text-foreground"
          : "border-border bg-surface text-foreground hover:bg-border/30"
      }`}
      style={{ touchAction: "none" }}
    >
      <span className="text-base font-semibold leading-none">
        {formatPickerValue(displayValue, decimals)}
      </span>
      {unit ? <span className="text-xs font-medium text-muted">{unit}</span> : null}
    </button>
  );
}
