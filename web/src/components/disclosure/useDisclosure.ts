"use client";

import { useEffect, useRef, useState } from "react";

/** A button that shows and hides a panel beside it. Escape closes the panel and gives focus
 * back to the button; a click outside the container closes it too. */
export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    function closeOnClickOutside(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnClickOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnClickOutside);
    };
  }, [open]);

  return {
    open,
    close: () => setOpen(false),
    toggle: () => setOpen((wasOpen) => !wasOpen),
    containerRef,
    buttonRef,
  };
}
