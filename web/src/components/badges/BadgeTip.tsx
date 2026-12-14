"use client";

import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BadgeTipProps {
  /** What the tip says, read as the button's description. */
  tip: ReactNode;
  onOpenChange: (open: boolean) => void;
  buttonClassName: string;
  /** The badge mark; its own label names the button (WCAG 2.5.3: no label hides the visible
   * caption). */
  children: ReactNode;
}

/** 059 RC-4: a badge mark as a button whose short tip opens on hover, keyboard focus or a tap,
 * and closes on Escape, a tap outside, blur or a second tap. It sits above the masthead's car
 * link, so a tap on it never opens the car. */
export function BadgeTip({ tip, onOpenChange, buttonClassName, children }: BadgeTipProps) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const root = useRef<HTMLSpanElement>(null);
  // A tap focuses the button before its click; the click alone toggles the tip then.
  const tapping = useRef(false);

  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange(next);
  };

  // A tip that leaves with its car, on expiry or a refresh, must not keep the carousel held.
  const release = useRef(onOpenChange);
  const wasOpen = useRef(false);
  useEffect(() => {
    release.current = onOpenChange;
    wasOpen.current = open;
  });
  useEffect(() => () => {
    if (wasOpen.current) release.current(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) change(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") change(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  });

  const onMouse = (next: boolean) => (event: PointerEvent) => {
    if (event.pointerType === "mouse") change(next);
  };

  return (
    <span
      ref={root}
      className="pointer-events-auto relative"
      onPointerEnter={onMouse(true)}
      onPointerLeave={onMouse(false)}
    >
      <button
        type="button"
        aria-describedby={tipId}
        className={cn("cursor-pointer", buttonClassName)}
        onPointerDown={(event) => (tapping.current = event.pointerType !== "mouse")}
        onFocus={() => tapping.current || change(true)}
        onBlur={() => change(false)}
        onClick={() => {
          change(tapping.current ? !open : true);
          tapping.current = false;
        }}
      >
        {children}
      </button>
      <span
        id={tipId}
        role="tooltip"
        hidden={!open}
        className="type-body-sm absolute end-0 bottom-full z-10 mb-2 w-max max-w-[min(70vw,16rem)] rounded-sm border border-ink bg-surface-0 px-2.5 py-1.5 text-start text-ink shadow-float"
      >
        {tip}
      </span>
    </span>
  );
}
