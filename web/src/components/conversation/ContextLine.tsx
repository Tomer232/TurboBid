"use client";

import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { useConversation } from "./ConversationProvider";

// §5: understated: muted small text, never a second card.
const LINE = "type-body-sm flex min-w-0 flex-wrap items-center gap-x-3 px-1 text-ink-muted";

/** §5: show only a specific car, an active refinement or the private comparison action. */
export function ContextLine({ onCompare }: { onCompare?: (label: string) => void }) {
  const t = useTranslations("conversation");
  const { turns, open, viewedCars, subject } = useConversation();
  const canCompare = onCompare && viewedCars.length >= 2;
  // 059C CC-1: a conversation opened on a car names it before the first question.
  if (!subject || (!turns.length && !open && !canCompare)) return null;
  const context = subject.kind === "listing"
    ? t.rich("asking_about", { title: subject.title, ...BIDI_TAGS })
    : subject.refining ? t("refining") : null;
  if (!context && !canCompare) return null;

  return (
    <p className={LINE} data-testid="chat-context">
      {context && <span className="min-w-0 truncate">{context}</span>}
      {canCompare && (
        <Button type="button" variant="quiet" size="inline" className="min-h-11 max-w-full whitespace-normal"
          onClick={() => onCompare(t("compare_privately"))}>
          {t("compare_privately")}
        </Button>
      )}
    </p>
  );
}
