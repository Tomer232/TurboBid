"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from "react";
import type { BadgeName } from "@/lib/api/types";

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
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

/** Why a control inside the carousel holds it still: an open badge tip, a car being opened, or
 * the visitor's own pause (A1, WCAG 2.2.2). */
export type HoldReason = `tip:${BadgeName}` | "opening" | "paused";

export interface Carousel {
  index: number;
  show: (index: number) => void;
  previous: () => void;
  next: () => void;
  hold: (reason: HoldReason, held: boolean) => void;
  /** 059C CC-1: stops the rotation for good, as the page leaves for the shown car. */
  pause: () => void;
  /** A1: whether the visitor paused the rotation, and the switch that pauses and resumes it. */
  paused: boolean;
  setPaused: (paused: boolean) => void;
  holdHandlers: HoldHandlers;
}

interface Selection {
  id: string | undefined;
  position: number;
}

/** RC-1: where the shown item is in `ids`. A new list keeps the same item by its ID; when that
 * item has left, the item now in its place shows, or the last one. */
function positionOf(selection: Selection, ids: string[]): number {
  const found = selection.id === undefined ? -1 : ids.indexOf(selection.id);
  return found >= 0 ? found : Math.max(0, Math.min(selection.position, ids.length - 1));
}

/** RV-4, RC-1, RC-3: which of the items in `ids` shows, from `initialPosition`. It moves on every
 * 5 seconds, except while it is held, while the tab is hidden, and never under reduced motion. */
export function useCarousel(ids: string[], initialPosition: number | (() => number) = 0): Carousel {
  const [selection, setSelection] = useState<Selection>(() => {
    const position = typeof initialPosition === "function" ? initialPosition() : initialPosition;
    return { id: ids[position], position };
  });
  const [pointedAt, setPointedAt] = useState(false);
  const [focused, setFocused] = useState(false);
  const focusArea = useRef<HTMLElement | null>(null);
  const [holds, setHolds] = useState<ReadonlySet<HoldReason>>(new Set());
  const tabHidden = useTabHidden();
  const count = ids.length;
  const index = positionOf(selection, ids);
  // The stored selection follows what shows: when the selected item moved, its new place; when it
  // left (its auction ended), the item in its place. A later change then starts from there.
  const shownId = ids[index];
  if (shownId !== undefined && (shownId !== selection.id || index !== selection.position)) {
    setSelection({ id: shownId, position: index });
  }
  const nextIndex = (index + 1) % Math.max(count, 1);
  const nextId = ids[nextIndex];
  const held = pointedAt || focused || holds.size > 0 || tabHidden;

  // A focused control that leaves with its car (an end, a refresh) takes the focus with it, and
  // the browser sends no blur. Once the cars change, the hold stays only while focus is still in.
  useEffect(() => {
    if (focused && !focusArea.current?.contains(document.activeElement)) setFocused(false);
  }, [ids, focused]);

  useEffect(() => {
    if (count < 2 || held || prefersReducedMotion()) return;
    const timer = setTimeout(() => setSelection({ id: nextId, position: nextIndex }), ADVANCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [index, count, held, nextId, nextIndex]);

  const show = (position: number) => setSelection({ id: ids[position], position });
  const hold = (reason: HoldReason, on: boolean) =>
    setHolds((current) => {
      if (current.has(reason) === on) return current;
      const changed = new Set(current);
      if (on) changed.add(reason);
      else changed.delete(reason);
      return changed;
    });

  return {
    index,
    show,
    previous: () => show((index - 1 + count) % count),
    next: () => show(nextIndex),
    hold,
    pause: () => hold("opening", true),
    paused: holds.has("paused"),
    setPaused: (paused) => hold("paused", paused),
    holdHandlers: {
      onPointerEnter: () => setPointedAt(true),
      onPointerLeave: () => setPointedAt(false),
      // A lifted finger points at nothing. Releasing here, not at the leave that follows, takes
      // effect before the tap's click: React commits a pointerup at once, a pointerleave later.
      onPointerUp: (event) => {
        if (event.pointerType === "touch") setPointedAt(false);
      },
      onFocus: (event) => {
        focusArea.current = event.currentTarget;
        setFocused(true);
      },
      onBlur: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      },
    },
  };
}
