"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { AttachButtons } from "@/components/chat/AttachButtons";
import { ChatBar, SkipToChatBar } from "@/components/chat/ChatBar";
import {
  newTurnId,
  useConversation,
  useConversationSubject,
  useSearchRestorer,
} from "@/components/conversation/ConversationProvider";
import { ComparisonReply } from "@/components/conversation/TurnReply";
import { FindProblem } from "@/components/find/FindProblem";
import { SellChat } from "@/components/sell-chat/SellChat";
import { DocumentConsent } from "@/components/seller/DocumentConsent";
import { canAttachDocuments, useSellChat } from "@/components/sell-chat/useSellChat";
import { useSession } from "@/components/session/SessionProvider";
import { Link } from "@/i18n/navigation";
import { findCars } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindFilters, FindOut, Problem } from "@/lib/api/types";
import {
  asksForComparison,
  isRefinement,
  refinedSearchText,
  type ComparisonTurn,
  type SearchTurn,
} from "@/lib/conversation";
import { DOCUMENT_RULES, fileProblem, PLATE_PHOTO_RULES } from "@/lib/file-rules";
import { FIND_LIMITS, textProblem } from "@/lib/question-text";
import { SearchResults, type Search } from "./SearchResults";

/** What the thin card above the bar says: the text's problem, a refusal from finding or from
 * the sell chat, or that selling needs a session. */
type Notice =
  | { kind: "text"; key: string }
  | { kind: "problem"; problem: Problem; namespace: "find" | "sell_chat" }
  | { kind: "sign_in" }
  | { kind: "comparison"; turn: ComparisonTurn };

/** The search on screen and the words that found it, which a short message refines (spec 049
 * §7); null words after a chip was removed, since they no longer match the filters. */
interface ShownSearch {
  search: Search;
  words: string | null;
}

/** §7: a search from the history, with today's live cars for its filters. */
function restoredSearch(turn: SearchTurn | null): ShownSearch | null {
  if (!turn?.filters) return null;
  return { search: { kind: "narrowed", filters: turn.filters }, words: turn.searchText };
}

/** The filters a refinement found, on top of the ones on screen when no words found those. */
function refinedSearch(shown: ShownSearch | null, refining: boolean, answer: FindOut): Search {
  if (refining && shown && shown.words === null && shown.search.kind === "narrowed") {
    return { kind: "narrowed", filters: { ...shown.search.filters, ...answer.filters } };
  }
  return { kind: "found", answer };
}

/** HM-13 to HM-18: the home page's chat bar. Find sends the text to "find me a car"; the answer
 * replaces the browsing view (`children`), and the text stays in the bar. Spec 024: words about
 * selling one's own car, or a photo from the bar's icons, open the sell chat in its place, and
 * the bar then talks to it. Both live in the page only, so a reload brings the browsing view
 * back. Spec 049: each search is a turn of the buyer's conversation; a short message refines
 * the search on screen, and a search brought back from the history shows against today's cars. */
export function HomeSearch({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const { user } = useSession();
  const sessionLoading = user === undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [finding, setFinding] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const conversation = useConversation();
  const [shown, setShown] = useState<ShownSearch | null>(() => restoredSearch(conversation.pendingRestoreRef.current));
  const search = shown?.search ?? null;
  const [selling, setSelling] = useState(false);
  const sell = useSellChat();
  useConversationSubject(selling ? null : { kind: "search", refining: shown !== null });
  useSearchRestorer((turn) => setShown(restoredSearch(turn)));
  // Wait for the owner view before sending a file to its document uploader.
  const addsDocuments = selling && canAttachDocuments(sell.listing);
  const documentsLoading = addsDocuments && sell.documentTarget !== sell.listing?.id;

  function showSellProblem(problem: Problem) {
    setNotice({ kind: "problem", problem, namespace: "sell_chat" });
  }

  /** SW-4: selling needs a session. Signed out, the thin card says so and nothing is sent. */
  function canSell(): boolean {
    if (!user) setNotice({ kind: "sign_in" });
    return Boolean(user);
  }

  function openSellView() {
    setShown(null);
    setSelling(true);
  }

  /** SW-11: on a refusal the typed text stays in the bar; the chat keeps its draft. */
  async function afterSellStep(step: Promise<Problem | null>) {
    const problem = await step;
    if (problem) showSellProblem(problem);
    else setText("");
  }

  async function find(words: string) {
    const refining = shown !== null && isRefinement(words);
    const searchText = refining && shown.words ? refinedSearchText(shown.words, words) : words;
    const turn: SearchTurn = { kind: "search", id: newTurnId(), text: words, status: "pending", searchText, filters: null, count: null };
    conversation.addTurn(turn);
    setFinding(true);
    let answer: FindOut;
    try {
      answer = await findCars(searchText);
    } catch (error) {
      conversation.updateTurn(turn.id, () => ({ ...turn, status: "failed" }));
      setNotice({ kind: "problem", problem: problemOf(error), namespace: "find" });
      return;
    } finally {
      setFinding(false);
    }
    if (answer.intent !== "sell") {
      const found = refinedSearch(shown, refining, answer);
      const filters = found.kind === "found" ? found.answer.filters : found.filters;
      const count = found.kind === "found" ? answer.results.length : null;
      conversation.updateTurn(turn.id, () => ({ ...turn, status: "found", filters, count }));
      setShown({ search: found, words: found.kind === "found" ? searchText : null });
      conversation.setPane("page");
      return;
    }
    // Spec 049 §7: the sell chat keeps its own messages, apart from the buyer's.
    conversation.removeTurn(turn.id);
    // SW-4: the same words are the sell chat's first message.
    if (!canSell()) return;
    openSellView();
    await afterSellStep(sell.sendMessage(words));
  }

  function submit() {
    setNotice(null);
    const found = textProblem(text, FIND_LIMITS);
    if (found) {
      setNotice({ kind: "text", key: found });
      return;
    }
    const words = text.trim();
    if (!selling && asksForComparison(words)) {
      compare(words);
      return;
    }
    void (selling ? afterSellStep(sell.sendMessage(words)) : find(words));
  }

  /** §7: an explicit comparison, from the public facts of the last two cars opened, private. */
  function compare(words: string) {
    const { turn, inChat } = conversation.compare(words);
    setText("");
    if (!inChat) setNotice({ kind: "comparison", turn });
  }

  /** SW-3, SW-14: a file from the attach or camera icon. */
  function chooseFile(file: File) {
    setNotice(null);
    if (addsDocuments) {
      sell.files.current?.addDocuments([file]);
      return;
    }
    const refused = fileProblem(file, PLATE_PHOTO_RULES);
    if (refused) {
      setNotice({ kind: "problem", problem: { status: 0, code: refused, request_id: null }, namespace: "sell_chat" });
      return;
    }
    if (!canSell()) return;
    openSellView();
    void afterSellStep(sell.sendPhoto(file, text.trim()));
  }

  function backToAllAuctions() {
    setShown(null);
    setSelling(false);
    sell.reset();
    setText("");
    setNotice(null);
    inputRef.current?.focus();
  }

  function removeFilter(filter: keyof FindFilters) {
    if (!search) return;
    const left = { ...(search.kind === "found" ? search.answer.filters : search.filters) };
    delete left[filter];
    if (Object.keys(left).length === 0) backToAllAuctions();
    else setShown({ search: { kind: "narrowed", filters: left }, words: null });
  }

  const pendingMessage = finding
    ? t("find.finding")
    : sell.pending === "photo"
      ? t("sell_chat.reading_photo")
      : t("sell_chat.sending");
  const bar = selling ? "sell_chat" : "find";

  return (
    <>
      <SkipToChatBar label={t("chat.skip_to_bar")} />
      {selling ? (
        <SellChat chat={sell} onBack={backToAllAuctions} onProblem={showSellProblem} />
      ) : search ? (
        <SearchResults search={search} onRemoveFilter={removeFilter} onBack={backToAllAuctions} />
      ) : (
        children
      )}
      <ChatBar
        label={t(`${bar}.label`)}
        placeholder={t(`${bar}.placeholder`)}
        submitLabel={t(`${bar}.submit`)}
        maxLength={FIND_LIMITS.max}
        text={text}
        onTextChange={setText}
        onSubmit={submit}
        pending={finding || sell.pending !== null}
        disabled={sessionLoading}
        pendingMessage={pendingMessage}
        notice={notice && <NoticeText notice={notice} />}
        onCloseNotice={() => setNotice(null)}
        inputRef={inputRef}
        tools={
          <AttachButtons
            attachLabel={addsDocuments ? t("sell_chat.attach_document") : t("sell_chat.attach")}
            cameraLabel={t("sell_chat.camera")}
            accept={(addsDocuments ? DOCUMENT_RULES : PLATE_PHOTO_RULES).types}
            disabled={sessionLoading || finding || sell.pending !== null || documentsLoading}
            onFile={chooseFile}
          />
        }
      />
      {addsDocuments && <DocumentConsent />}
    </>
  );
}

function NoticeText({ notice }: { notice: Notice }) {
  const t = useTranslations();
  switch (notice.kind) {
    case "text":
      return <p role="alert">{t(`field_errors.${notice.key}`)}</p>;
    case "problem":
      return <FindProblem problem={notice.problem} namespace={notice.namespace} />;
    case "sign_in":
      return (
        <p role="alert">
          {t.rich("sell_chat.sign_in", {
            link: (chunks) => <Link href={{ pathname: "/sign-in", query: { next: "/" } }}>{chunks}</Link>,
          })}
        </p>
      );
    case "comparison":
      return <ComparisonReply turn={notice.turn} />;
  }
}
