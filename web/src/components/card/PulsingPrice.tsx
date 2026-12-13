"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { PULSE_MS } from "@/components/auction/useLiveListing";
import { cn } from "@/lib/utils";

/** 056 Demo G: how far a newly accepted price grows before it settles. */
export const PULSE_SCALE = 1.06;
/** The top of the pulse, as a share of `PULSE_MS`. */
const PEAK_OFFSET = 0.4;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

interface PulsingPriceProps {
  /** A new key starts a pulse; null shows the price at rest. */
  pulseKey: number | null;
  children: ReactNode;
}

/** 056 Demo G: a newly accepted price turns green and grows to about 106%, then settles, in
 * `PULSE_MS`. Only a transform moves, so nothing around it shifts. A new key during a pulse
 * starts again from the size the price has reached, so a burst never makes it flash. With
 * reduced motion the green highlight stays still. */
export function PulsingPrice({ pulseKey, children }: PulsingPriceProps) {
  const priceRef = useRef<HTMLSpanElement>(null);
  const runningPulse = useRef<Animation | null>(null);

  useEffect(() => {
    const price = priceRef.current;
    if (pulseKey === null || !price || typeof price.animate !== "function") return;
    if (window.matchMedia(REDUCED_MOTION).matches) return;
    const reached = getComputedStyle(price).transform;
    runningPulse.current?.cancel();
    runningPulse.current = price.animate(
      [
        { transform: reached === "none" || reached === "" ? "scale(1)" : reached },
        { transform: `scale(${PULSE_SCALE})`, offset: PEAK_OFFSET },
        { transform: "scale(1)" },
      ],
      { duration: PULSE_MS, easing: "ease-out" },
    );
  }, [pulseKey]);

  return (
    <span
      ref={priceRef}
      data-pulse={pulseKey ?? undefined}
      className={cn(
        "inline-block origin-center rounded-sm transition-colors duration-150",
        pulseKey !== null && "bg-verified-tint text-verified ring-2 ring-verified-tint",
      )}
    >
      {children}
    </span>
  );
}
