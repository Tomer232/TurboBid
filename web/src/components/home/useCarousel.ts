"use client";

import { useEffect, useState, useSyncExternalStore, type FocusEvent } from "react";

// RV-4: how long each car stays before the next one.
const ADVANCE_AFTER_MS = 5000;

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function useTabHidden(): boolean {
  return useSyncExternalStore(subscribeToVisibility, () => document.hidden, () => false);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The events that hold the carousel still while the visitor points at or works inside it. */
export interface HoldHandlers {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

export interface Carousel {
  index: number;
  show: (index: number) => void;
  previous: () => void;
  next: () => void;
  /** 059C CC-1: stops the rotation for good, as the page leaves for the shown car. */
  pause: () => void;
  holdHandlers: HoldHandlers;
}

/** RV-4: which of `count` items shows, from `initialIndex`. It moves on every 5 seconds, except
 * while it is held, while the tab is hidden, after a pause, and never under reduced motion. */
export function useCarousel(count: number, initialIndex: number | (() => number) = 0): Carousel {
  const [index, setIndex] = useState(initialIndex);
  const [paused, setPaused] = useState(false);
  const [pointedAt, setPointedAt] = useState(false);
  const [focused, setFocused] = useState(false);
  const tabHidden = useTabHidden();

  useEffect(() => {
    if (count < 2 || paused || pointedAt || focused || tabHidden || prefersReducedMotion()) return;
    const timer = setTimeout(() => setIndex((shown) => (shown + 1) % count), ADVANCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [index, count, paused, pointedAt, focused, tabHidden]);

  return {
    index,
    show: setIndex,
    previous: () => setIndex((index - 1 + count) % count),
    next: () => setIndex((index + 1) % count),
    pause: () => setPaused(true),
    holdHandlers: {
      onPointerEnter: () => setPointedAt(true),
      onPointerLeave: () => setPointedAt(false),
      onFocus: () => setFocused(true),
      onBlur: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      },
    },
  };
}
