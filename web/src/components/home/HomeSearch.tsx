"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { ChatBar, SkipToChatBar } from "@/components/chat/ChatBar";
import { FindProblem } from "@/components/find/FindProblem";
import { findCars } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindFilters, Problem } from "@/lib/api/types";
import { FIND_LIMITS, textProblem } from "@/lib/question-text";
import { SearchResults, type Search } from "./SearchResults";

/** HM-13 to HM-18: the home page's chat bar. Find sends the text to "find me a car"; the answer
 * replaces the browsing view (`children`), and the text stays in the bar. The search lives in
 * the page only, so a reload brings the browsing view back. */
export function HomeSearch({ children }: { children: ReactNode }) {
  const t = useTranslations("find");
  const chat = useTranslations("chat");
  const fieldErrors = useTranslations("field_errors");
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [textProblemKey, setTextProblemKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [search, setSearch] = useState<Search | null>(null);

  function clearNotice() {
    setTextProblemKey(null);
    setProblem(null);
  }

  async function find() {
    clearNotice();
    const found = textProblem(text, FIND_LIMITS);
    if (found) {
      setTextProblemKey(found);
      return;
    }
    setPending(true);
    try {
      setSearch({ kind: "found", answer: await findCars(text.trim()) });
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  function backToAllAuctions() {
    setSearch(null);
    setText("");
    clearNotice();
    inputRef.current?.focus();
  }

  function removeFilter(filter: keyof FindFilters) {
    if (!search) return;
    const left = { ...(search.kind === "found" ? search.answer.filters : search.filters) };
    delete left[filter];
    if (Object.keys(left).length === 0) backToAllAuctions();
    else setSearch({ kind: "narrowed", filters: left });
  }

  const notice = textProblemKey ? (
    <p role="alert">{fieldErrors(textProblemKey)}</p>
  ) : (
    problem && <FindProblem problem={problem} />
  );

  return (
    <>
      <SkipToChatBar label={chat("skip_to_bar")} />
      {search ? <SearchResults search={search} onRemoveFilter={removeFilter} onBack={backToAllAuctions} /> : children}
      <ChatBar
        label={t("label")}
        placeholder={t("placeholder")}
        submitLabel={t("submit")}
        maxLength={FIND_LIMITS.max}
        text={text}
        onTextChange={setText}
        onSubmit={find}
        pending={pending}
        pendingMessage={t("finding")}
        notice={notice}
        onCloseNotice={clearNotice}
        inputRef={inputRef}
      />
    </>
  );
}
