"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { PULSE_MS } from "@/components/auction/useLiveListing";

// About 106% and back, by transform only, so nothing around the price moves.
const PULSE_FRAMES: Keyframe[] = [
  { transform: "scale(1)" },
  { transform: "scale(1.06)", offset: 0.4 },
  { transform: "scale(1)" },
];

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** 056 Demo G: whether the price is highlighted, for `PULSE_MS` after each new `pulseKey`.
 * The key the price mounts with is not new, so a load never pulses. A newer key during a
 * pulse restarts it at the latest price instead of queueing another. Without reduced motion
 * the element also scales up and back; with it, the highlight alone holds still. */
export function usePricePulse(pulseKey: number, element: RefObject<HTMLElement | null>): boolean {
  const [endedKey, setEndedKey] = useState(pulseKey);
  const running = useRef<Animation | null>(null);
  const pulsing = pulseKey !== endedKey;

  useEffect(() => {
    if (!pulsing) return;
    const target = element.current;
    running.current?.cancel();
    if (target?.animate && !prefersReducedMotion()) {
      running.current = target.animate(PULSE_FRAMES, { duration: PULSE_MS, easing: "ease-out" });
    }
    const timer = setTimeout(() => setEndedKey(pulseKey), PULSE_MS);
    return () => clearTimeout(timer);
  }, [pulsing, pulseKey, element]);

  useEffect(() => () => running.current?.cancel(), []);

  return pulsing;
}
