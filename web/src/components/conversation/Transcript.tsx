"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { subjectChangesAt, type SearchAction, type Turn } from "@/lib/conversation";
import { useConversation } from "./ConversationProvider";
import { TurnReply } from "./TurnReply";

// The buyer's own message: a quiet surface at the inline end, as in a chat.
const BUYER_MESSAGE = "ms-auto max-w-[85%] rounded-lg bg-surface-2 px-3.5 py-2 wrap-anywhere";

// §5: an understated divider where the subject of the history changes.
const DIVIDER = "type-label flex items-center gap-2 text-ink-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line";

function SubjectDivider({ turn }: { turn: Turn }) {
  const t = useTranslations("conversation");
  return (
    <li className={DIVIDER}>
      {turn.kind === "question" ? (
        <bdi dir="auto" className="foreign max-w-[70%] truncate">
          {turn.title}
        </bdi>
      ) : (
        t("divider_search")
      )}
    </li>
  );
}

/** §1, §5: the buyer's messages and their concise replies, oldest first, with a divider where
 * the subject changes. The newest comes into view when it is added. */
function TurnList({ onRestore }: { onRestore: (turn: SearchAction) => void }) {
  const t = useTranslations("conversation");
  const { turns } = useConversation();
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length]);

  return (
    <ol className="flex flex-col gap-4" aria-label={t("heading")}>
      {turns.flatMap((turn, index) => [
        subjectChangesAt(turns, index) && <SubjectDivider key={`${turn.id}-divider`} turn={turn} />,
        <li key={turn.id} className="flex flex-col gap-2" data-turn={turn.kind}>
          <p dir="auto" className={BUYER_MESSAGE}>
            <span className="sr-only">{t("buyer_message")} </span>
            {turn.text}
          </p>
          <div className="type-body-sm">
            <span className="sr-only">{t("reply")} </span>
            <TurnReply turn={turn} onRestore={onRestore} />
          </div>
        </li>,
      ])}
      <li ref={endRef} aria-hidden="true" />
    </ol>
  );
}

/** §1, §2, §3: the chat column or pane: the history with its collapse and new-conversation
 * controls, then the place the chat bar moves into. On a car that takes no questions there is
 * no bar, and a line says so. */
export function Transcript() {
  const t = useTranslations("conversation");
  const { subject, setCollapsed, reset, restoreSearch, setComposerElement } = useConversation();
  const router = useRouter();

  function restore(turn: SearchAction) {
    if (!restoreSearch(turn)) router.push("/");
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2">
        <h2 className="type-label me-auto uppercase">{t("heading")}</h2>
        <Button type="button" variant="quiet" size="inline" className="min-h-11" onClick={() => setCollapsed(true)}>
          {t("collapse")}
        </Button>
        <Button type="button" variant="quiet" size="inline" className="min-h-11" onClick={reset}>
          {t("new")}
        </Button>
      </div>
      <div className="flex-1 px-4 py-4 xl:overflow-y-auto">
        <TurnList onRestore={restore} />
      </div>
      {subject?.kind === "listing" && !subject.canAsk && (
        <p className="type-body-sm border-t border-line px-4 py-3 text-ink-muted">{t("cannot_ask")}</p>
      )}
      <div ref={setComposerElement} className="sticky bottom-0 flex-none" />
    </>
  );
}
