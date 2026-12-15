"use client";

import { useEffect, useRef } from "react";

/** 061F U5.4a: when a line joins the log, the question under it comes into view above the fixed
 * composer and its fade. A turn taller than the room left, such as the registry card with the
 * model's figures on a phone, keeps its own start in view instead, below the sticky header.
 * The header clearance is the log lines' scroll margin; the composer clearance is the page's
 * scroll padding while the chat dock is shown. */
export function useRevealNewest(lineCount: number) {
  const logRef = useRef<HTMLOListElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lineCount === 0) return;
    endRef.current?.scrollIntoView({ block: "nearest" });
    const newest = logRef.current?.lastElementChild;
    if (!newest) return;
    const headerClearance = parseFloat(getComputedStyle(newest).scrollMarginTop) || 0;
    if (newest.getBoundingClientRect().top < headerClearance) newest.scrollIntoView({ block: "start" });
  }, [lineCount]);

  return { logRef, endRef };
}
