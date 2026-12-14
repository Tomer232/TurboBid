import { useEffect, useState } from "react";

// Inputs that open no keyboard: a banner beside them covers nothing being typed.
const NON_TEXT_INPUTS = new Set([
  "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);
// A modal confirmation (the bid dialog among them) or any page that marks itself modal.
const MODAL = '[data-slot="dialog-content"], [role="alertdialog"], [aria-modal="true"], dialog[open]';
/** How long focus that fell out of a closing dialog may take to come back before the hold ends
 * anyway. Radix returns it a few tasks after the dialog leaves; a dialog that returns it nowhere
 * must not hold banners for good. */
export const FOCUS_RETURN_LIMIT_MS = 500;

function isTextEntry(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(element.type);
}

function isProtected(): boolean {
  return isTextEntry(document.activeElement) || document.querySelector(MODAL) !== null;
}

function focusIsNowhere(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/** Calls `report(true)` as soon as someone types or a modal opens, and `report(false)` only once
 * that has ended and focus has settled: Tab leaves a field through a moment with no focus, and a
 * closing dialog drops focus to the body before giving it back. Returns the cleanup. */
function watchProtectedActivity(report: (held: boolean) => void): () => void {
  let held = false;
  let focusWasInModal = false;
  let protectionEndedAt = 0;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  const scheduleRelease = (delay: number) => {
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(release, delay);
  };

  const release = () => {
    releaseTimer = undefined;
    if (isProtected()) return;
    const waited = Date.now() - protectionEndedAt;
    if (focusWasInModal && focusIsNowhere() && waited < FOCUS_RETURN_LIMIT_MS) {
      // Focus is on its way back from the dialog; its focusin checks again sooner.
      scheduleRelease(FOCUS_RETURN_LIMIT_MS - waited);
      return;
    }
    held = false;
    focusWasInModal = false;
    report(false);
  };

  const check = () => {
    if (isProtected()) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      // Kept until the release: a busy Confirm button can drop focus before the dialog leaves.
      if (document.activeElement?.closest(MODAL)) focusWasInModal = true;
      if (!held) report((held = true));
      return;
    }
    if (!held) return;
    if (releaseTimer === undefined) protectionEndedAt = Date.now();
    // After the current task: the focusin that follows a focusout, or React's next commit.
    scheduleRelease(0);
  };

  const afterFocusMoves = () => queueMicrotask(check);
  document.addEventListener("focusin", afterFocusMoves);
  document.addEventListener("focusout", afterFocusMoves);
  // Dialogs are portalled into the body and leave it when they close.
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true });
  check();
  return () => {
    clearTimeout(releaseTimer);
    document.removeEventListener("focusin", afterFocusMoves);
    document.removeEventListener("focusout", afterFocusMoves);
    observer.disconnect();
  };
}

/** NEW-2: whether someone is typing or a modal dialog is open, so a banner waits. Flows the
 * page cannot see this way, such as an upload, use useHoldNewListings. */
export function useProtectedActivity(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => watchProtectedActivity(setHeld), []);
  return held;
}
