"use client";

import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BadgeTipProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The id of the tip this button opens. The caller lays the tip out, so that one open tip at a
   * time takes its own place instead of covering what lies around the button. */
  tipId: string;
  buttonClassName: string;
  /** The badge mark; its own label names the button (WCAG 2.5.3: no label hides the visible
   * caption). */
  children: ReactNode;
}

/** 059 RC-4: a badge mark as a button whose short tip opens on hover, keyboard focus or a tap,
 * and closes on Escape, a tap outside the button and its tip, blur or a second tap. It sits above
 * the masthead's car link, so a tap on it never opens the car. */
export function BadgeTip({ open, onOpenChange, tipId, buttonClassName, children }: BadgeTipProps) {
  const button = useRef<HTMLButtonElement>(null);
  // A tap focuses the button before its click; the click alone toggles the tip then.
  const tapping = useRef(false);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      const onTip = document.getElementById(tipId)?.contains(target);
      if (!button.current?.contains(target) && !onTip) onOpenChange(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  });

  const openOnMouse = (event: PointerEvent) => {
    if (event.pointerType === "mouse") onOpenChange(true);
  };

  return (
    <span className="pointer-events-auto relative" onPointerEnter={openOnMouse}>
      <button
        ref={button}
        type="button"
        aria-describedby={tipId}
        className={cn("cursor-pointer", buttonClassName)}
        onPointerDown={(event) => (tapping.current = event.pointerType !== "mouse")}
        onFocus={() => tapping.current || onOpenChange(true)}
        onBlur={() => onOpenChange(false)}
        onClick={() => {
          onOpenChange(tapping.current ? !open : true);
          tapping.current = false;
        }}
      >
        {children}
      </button>
    </span>
  );
}
