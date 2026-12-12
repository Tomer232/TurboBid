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
export function ContextLine() {
  const t = useTranslations("conversation");
  const { turns, subject, collapsed, setCollapsed } = useConversation();
  if (subject === null || turns.length === 0) return null;

  return (
    <p className={LINE} data-testid="chat-context">
      <span className="min-w-0 truncate">
        {subject.kind === "listing"
          ? t.rich("asking_about", { title: subject.title, ...BIDI_TAGS })
          : t(subject.refining ? "refining" : "searching")}
      </span>
      {collapsed && turns.length >= TURNS_BEFORE_CONVERSATION && (
        <Button type="button" variant="quiet" size="inline" className="min-h-9" onClick={() => setCollapsed(false)}>
          {t("reopen", { count: turns.length })}
        </Button>
      )}
    </p>
  );
}
