"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

type Motion = "spinning" | "settling" | "still";

const MOTION_CLASS: Record<Motion, string> = {
  spinning: "motion-safe:animate-wheel-spin",
  settling: "motion-safe:animate-wheel-settle",
  still: "",
};

const SPOKE_ANGLES = [0, 72, 144, 216, 288];

// 061I: under 375px the wheel shrinks with the wordmark rather than leave it, so the logo stays
// whole on the narrowest phones.
const WHEEL =
  "h-[36px] w-[54px] shrink-0 text-brand max-md:h-[29px] max-md:w-[43.5px] max-[374px]:h-[14px] max-[374px]:w-[21px]";

// A navigation that never commits (blocked, or failed) must not leave the wheel turning.
const NAVIGATION_TIMEOUT_MS = 10_000;

/** True for a plain click on a link that the router will take to another page of this site. */
function leadsToAnotherPage(event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")) return false;
  if (link.target && link.target !== "_self") return false;
  return (
    link.origin === window.location.origin &&
    (link.pathname !== window.location.pathname || link.search !== window.location.search)
  );
}

/** Calls `onChange` each time the page's path or query string changes after the first render. */
function RouteChangeSignal({ onChange }: { onChange: () => void }) {
  const url = `${usePathname()}?${useSearchParams()}`;
  const previousUrl = useRef(url);

  useEffect(() => {
    if (previousUrl.current === url) return;
    previousUrl.current = url;
    onChange();
  }, [url, onChange]);

  return null;
}

/**
 * SH-1: the wheel in front of the wordmark. Its spokes turn while the document loads and while a
 * link's page is on its way, then finish the turn they are on and slow to a stop, so even a fast
 * load shows one full turn. The smoke puffs once. Reduced motion keeps it still.
 */
export function HeaderWheel() {
  const [motion, setMotion] = useState<Motion>("spinning");
  const loading = useRef(true);
  const navigationTimeout = useRef<number | undefined>(undefined);

  const finishLoading = useCallback(() => {
    loading.current = false;
    window.clearTimeout(navigationTimeout.current);
  }, []);

  const startLoading = useCallback(() => {
    loading.current = true;
    window.clearTimeout(navigationTimeout.current);
    navigationTimeout.current = window.setTimeout(finishLoading, NAVIGATION_TIMEOUT_MS);
    setMotion((current) => (current === "still" ? "spinning" : current));
  }, [finishLoading]);

  useEffect(() => {
    if (document.readyState === "complete") {
      finishLoading();
      return;
    }
    window.addEventListener("load", finishLoading, { once: true });
    return () => window.removeEventListener("load", finishLoading);
  }, [finishLoading]);

  useEffect(() => {
    function startOnLinkClick(event: MouseEvent) {
      if (leadsToAnotherPage(event)) startLoading();
    }
    // Capture: the router's own click handler cancels the event before it would bubble here.
    document.addEventListener("click", startOnLinkClick, true);
    return () => {
      document.removeEventListener("click", startOnLinkClick, true);
      window.clearTimeout(navigationTimeout.current);
    };
  }, [startLoading]);

  // Each turn ends where it began, so stopping on a turn's end never jumps the spokes.
  function stopAfterThisTurn() {
    if (!loading.current) setMotion("settling");
  }

  function afterSettling() {
    setMotion(loading.current ? "spinning" : "still");
  }

  return (
    <>
      <svg
        viewBox="0 0 126 84"
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
        data-motion={motion}
        className={WHEEL}
      >
        <g className="origin-[45px_76px] motion-safe:animate-wheel-puff">
          <path d="M2 64a8 8 0 0 1 9-9c3-12 19-12 22 1q-6-1-9 5 7-5 11 1 2 8 10 14H16q-6 0-7-5h19L7 68q-4 0-5-4Z" />
        </g>
        <g transform="translate(88 42) skewX(-16) scale(.81 1)">
          <path d="M-12-39C-54-31-54 31-12 39H-20a39 39 0 0 1 0-78Z" />
          <circle r="32.5" fill="none" stroke="currentColor" strokeWidth="13" />
          <g
            className={MOTION_CLASS[motion]}
            onAnimationIteration={stopAfterThisTurn}
            onAnimationEnd={afterSettling}
          >
            {SPOKE_ANGLES.map((angle) => (
              <path
                key={angle}
                transform={`rotate(${angle})`}
                d="M-5-4Q-4-16-14-24L-2-28Q5-18 4-4Z"
              />
            ))}
            <circle r="6" fill="none" stroke="currentColor" strokeWidth="6" />
          </g>
        </g>
      </svg>
      <Suspense fallback={null}>
        <RouteChangeSignal onChange={finishLoading} />
      </Suspense>
    </>
  );
}
