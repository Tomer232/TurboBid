"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BadgeName, ReasonOut } from "@/lib/api/types";
import { useReasonText } from "./BadgeReasons";
import { NoticeMark } from "./NoticeMark";

export function BadgeNotice({ badge, notices }: { badge: BadgeName; notices: ReasonOut[] }) {
  const t = useTranslations("badges");
  const reasonText = useReasonText();
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") setOpen(false);
    }
    function onOutsidePress(event: PointerEvent): void {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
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
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !anchor.current?.contains(document.activeElement)) setOpen(false);
      }}
    >
      <Button
        type="button"
        variant="quiet"
        size="inline"
        className="size-7 no-underline"
        aria-label={t("notice_label", { badge: t(badge) })}
        aria-expanded={open}
        aria-controls={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
      >
        <NoticeMark />
      </Button>
      <div id={id} hidden={!open} className="absolute start-0 top-full z-20 w-max max-w-52">
        <ul aria-label={t("notice_heading")} className="type-body-sm flex flex-col gap-2 rounded-md border border-line bg-surface-1 p-3 shadow-md">
          {notices.map((notice, index) => <li key={index}>{reasonText(notice)}</li>)}
        </ul>
      </div>
    </div>
  );
}
