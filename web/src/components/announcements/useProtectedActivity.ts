import { useSyncExternalStore } from "react";

// Inputs that open no keyboard: a banner beside them covers nothing being typed.
const NON_TEXT_INPUTS = new Set([
  "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);
// A modal confirmation (the bid dialog among them) or any page that marks itself modal.
const MODAL = '[data-slot="dialog-content"], [role="alertdialog"], [aria-modal="true"], dialog[open]';

function isTextEntry(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(element.type);
}

function isProtected(): boolean {
  return isTextEntry(document.activeElement) || document.querySelector(MODAL) !== null;
}

function subscribe(onChange: () => void): () => void {
  // Focus has settled on its new element only after focusout has finished.
  const afterFocusMoves = () => queueMicrotask(onChange);
  document.addEventListener("focusin", afterFocusMoves);
  document.addEventListener("focusout", afterFocusMoves);
  // Dialogs are portalled into the body and leave it when they close.
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    document.removeEventListener("focusin", afterFocusMoves);
    document.removeEventListener("focusout", afterFocusMoves);
    observer.disconnect();
  };
}

/** NEW-2: whether someone is typing or a modal dialog is open, so a banner waits. Flows the
 * page cannot see this way, such as an upload, use useHoldNewListings. */
export function useProtectedActivity(): boolean {
  return useSyncExternalStore(subscribe, isProtected, () => false);
}
