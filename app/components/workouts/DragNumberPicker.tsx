"use client";

import { useEffect, useRef, useState } from "react";
import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";

const DEBUG = "[DragNumberPicker]";
/** Pixels of vertical drag per step. */
const PX_PER_STEP = 12;

type DragNumberPickerProps = {
  values: number[];
  value: number;
  onChange: (next: number) => void;
  label: string;
  unit?: string;
};

function clampIndex(index: number, length: number): number {
  return Math.min(length - 1, Math.max(0, index));
}

/**
 * Inline value control: press and drag vertically on the chip to change the number.
 * No portal / overlay — the chip itself is the drag surface.
 */
export default function DragNumberPicker({
  values,
  value,
  onChange,
  label,
  unit,
}: DragNumberPickerProps) {
  const [displayValue, setDisplayValue] = useState(value);
  const [dragging, setDragging] = useState(false);

  const rootRef = useRef<HTMLButtonElement | null>(null);
  const valuesRef = useRef(values);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startIndex: number;
  } | null>(null);

  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  useEffect(() => {
    valueRef.current = value;
    if (!dragRef.current) {
      setDisplayValue(value);
    }
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    const emit = (index: number, reason: string) => {
      const next = valuesRef.current[clampIndex(index, valuesRef.current.length)];
      if (typeof next !== "number") {
        return;
      }
      setDisplayValue(next);
      if (next !== valueRef.current) {
        console.log(DEBUG, "onChange", { label, next, reason });
        onChangeRef.current(next);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      const startIndex = Math.max(0, valuesRef.current.indexOf(valueRef.current));
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startIndex,
      };
      setDragging(true);
      console.log(DEBUG, "pointerdown", {
        label,
        pointerId: event.pointerId,
        startY: event.clientY,
        startIndex,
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
      const nextIndex = clampIndex(drag.startIndex + steps, valuesRef.current.length);
      emit(nextIndex, "pointermove");
      event.preventDefault();
    };

    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const deltaY = drag.startY - event.clientY;
      const steps = Math.round(deltaY / PX_PER_STEP);
      const nextIndex = clampIndex(drag.startIndex + steps, valuesRef.current.length);
      console.log(DEBUG, "pointerup", {
        label,
        deltaY,
        steps,
        nextIndex,
        next: valuesRef.current[nextIndex],
      });
      emit(nextIndex, "pointerup");
      dragRef.current = null;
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
      <span className="text-base font-semibold leading-none">{displayValue}</span>
      {unit ? <span className="text-xs font-medium text-muted">{unit}</span> : null}
    </button>
  );
}
