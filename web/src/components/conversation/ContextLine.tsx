"use client";

import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { TURNS_BEFORE_CONVERSATION } from "@/lib/conversation";
import { useConversation } from "./ConversationProvider";

// §5: understated: muted small text, never a second card.
const LINE = "type-body-sm flex min-w-0 flex-wrap items-center gap-x-3 px-1 text-ink-muted";

/** §5: once the buyer has a history, the line above the bar names what the next message is
 * about: the car on screen, or a search. A collapsed conversation can be reopened from here. */
export function ContextLine({ onCompare }: { onCompare?: (label: string) => void }) {
  const t = useTranslations("conversation");
  const { turns, viewedCars, subject, collapsed, setCollapsed } = useConversation();
  const canCompare = onCompare && viewedCars.length >= 2;
  if (subject === null || (!turns.length && !canCompare)) return null;

  return (
    <p className={LINE} data-testid="chat-context">
      <span className="min-w-0 truncate">
        {subject.kind === "listing"
          ? t.rich("asking_about", { title: subject.title, ...BIDI_TAGS })
          : t(subject.refining ? "refining" : "searching")}
      </span>
      {canCompare && (
        <Button type="button" variant="quiet" size="inline" className="min-h-11 max-w-full whitespace-normal"
          onClick={() => onCompare(t("compare_privately"))}>
          {t("compare_privately")}
        </Button>
      )}
      {collapsed && turns.length >= TURNS_BEFORE_CONVERSATION && (
        <Button type="button" variant="quiet" size="inline" className="min-h-9" onClick={() => setCollapsed(false)}>
          {t("reopen", { count: turns.length })}
        </Button>
      )}
    </p>
  );
}
