"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BadgeName, ReasonOut } from "@/lib/api/types";
import { useReasonText } from "./reason-text";
import { NoticeMark } from "./NoticeMark";

/** TB-3, AC-2: preview notices on hover and focus, with a toggle for deliberate activation. */
export function BadgeNotice({ badge, notices }: { badge: BadgeName; notices: ReasonOut[] }) {
  const t = useTranslations("badges");
  const reasonText = useReasonText("buyer");
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  // A pointer press can follow a hover preview. Press again to dismiss the pinned notice.
  const [visibility, setVisibility] = useState<"closed" | "preview" | "expanded">("closed");
  const open = visibility !== "closed";

  function preview(): void {
    setVisibility((current) => current === "closed" ? "preview" : current);
  }

  useEffect(() => {
    if (!open) return;
    function onEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") setVisibility("closed");
    }
    function onOutsidePress(event: PointerEvent): void {
      if (!anchor.current?.contains(event.target as Node)) setVisibility("closed");
    }
    document.addEventListener("keydown", onEscape);
    document.addEventListener("pointerdown", onOutsidePress);
    return () => {
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("pointerdown", onOutsidePress);
    };
  }, [open]);

  return (
    <div
      ref={anchor}
      className="absolute start-15 top-3"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") preview(); }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !anchor.current?.contains(document.activeElement)) {
          setVisibility((current) => current === "preview" ? "closed" : current);
        }
      }}
    >
      <Button
        type="button"
        variant="quiet"
        size="inline"
        className="size-7 no-underline"
        aria-label={t(`notice_label.${badge}`)}
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={open ? id : undefined}
        onFocus={preview}
        onBlur={() => setVisibility("closed")}
        onClick={(event) => {
          const fromPointer = event.detail > 0;
          setVisibility((current) => {
            const close = current === "expanded" || (current === "preview" && !fromPointer);
            return close ? "closed" : "expanded";
          });
        }}
      >
        <NoticeMark />
      </Button>
      <div id={id} hidden={!open} className="absolute start-0 top-full z-20 w-max max-w-52">
        <ul aria-label={t("notice_heading")} className="type-body-sm flex flex-col gap-2 rounded-md border border-line bg-surface-1 p-3">
          {notices.map((notice, index) => <li key={index}>{reasonText(notice)}</li>)}
        </ul>
      </div>
    </div>
  );
}
