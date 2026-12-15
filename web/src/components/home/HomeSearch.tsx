"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { AttachButtons } from "@/components/chat/AttachButtons";
import { ChatBar, SkipToChatBar } from "@/components/chat/ChatBar";
import { useComposerNotice } from "@/components/chat/useComposerNotice";
import {
  newTurnId,
  useConversation,
  useConversationSubject,
  useSearchRestorer,
} from "@/components/conversation/ConversationProvider";
import { keepsExploration, useCarReferences } from "@/components/conversation/car-references";
import { ComparisonReply } from "@/components/conversation/TurnReply";
import { turnView, type TurnView } from "@/components/conversation/turn-views";
import { useTurnViewCapture } from "@/components/conversation/useTurnViewCapture";
import { useFilterText } from "@/components/find/useFilterText";
import { FindProblem } from "@/components/find/FindProblem";
import { SELL_QUERY } from "@/components/header/MainNav";
import { useMarkSelling } from "@/components/header/useSelling";
import { SellChat } from "@/components/sell-chat/SellChat";
import { SellerIntake } from "@/components/sell-intake/seller-intake";
import { SellerIntakeView } from "@/components/sell-intake/SellerIntakeView";
import { useSellerIntake } from "@/components/sell-intake/useSellerIntake";
import { DocumentConsent } from "@/components/seller/DocumentConsent";
import { canAttachDocuments, SellChatMemory, useSellChat } from "@/components/sell-chat/useSellChat";
import { useSession } from "@/components/session/SessionProvider";
import { useReturnedIntent } from "@/components/session/useReturnedIntent";
import { useRouter } from "@/i18n/navigation";
import { findCars, readPlatePhoto } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindFilters, FindOut, Problem, UserOut } from "@/lib/api/types";
import {
  comparisonIntent,
  continuedText,
  isRefinement,
  refinedSearchText,
  type ComparisonTurn,
  type Search,
  type SearchAction,
  type SearchTurn,
} from "@/lib/conversation";
import { DOCUMENT_RULES, fileProblem, PLATE_PHOTO_RULES } from "@/lib/file-rules";
import { FAMILY_CAR_SEATS, summaryOf } from "@/lib/find-summary";
import { FIND_LIMITS, textProblem } from "@/lib/question-text";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { ReferenceChoice } from "./ReferenceChoice";
import { SearchResults } from "./SearchResults";
import { SearchSuggestions } from "./SearchSuggestions";

/** What the thin card above the bar says: the text's problem, a refusal from finding or from
 * the sell chat, or that selling needs a session. */
type Notice =
  | { kind: "text"; key: string }
  | { kind: "problem"; problem: Problem; namespace: "find" | "sell_chat" }
  | { kind: "unclear" }
  | { kind: "sign_in"; text: string }
  | { kind: "returned" }
  | { kind: "return_expired" }
  | { kind: "comparison"; turn: ComparisonTurn }
  /** 065H: which shown car the buyer means, asked before anything is sent about it. */
  | { kind: "reference"; decision: RoutingDecision; view: TurnView }
  | { kind: "reading_cars" };

/** 061 D-4, 056E E16: a follow-up the server could not search comes back as a question with no
 * cars. The cars of the last search stay under it, with that search's filters, until a choice
 * or a new search replaces them; only a search that ran and matched nothing shows no cars. */
function withLastCars(answer: FindOut, shown: Search | null): FindOut {
  const unsearched = answer.clarification && answer.results.length === 0;
  if (!unsearched || shown?.kind !== "found" || shown.answer.results.length === 0) return answer;
  const { clarification, notices, alternatives } = answer;
  return { ...shown.answer, clarification, notices, alternatives, watch: null };
}

/** The home bar on screen, which takes what comes back for a search sent before it remounted. */
interface MountedHomeBar {
  setText: Dispatch<SetStateAction<string>>;
  setFinding: (finding: boolean) => void;
  setNotice: (notice: Notice) => void;
}

/** 059J J4: what the home bar holds for one visit to the home page. A language switch remounts
 * the page within the visit, and the new bar carries on with the same draft and the same search
 * on its way, so that search still locks the bar and its answer arrives once. 061F: an open sell
 * chat carries on the same way, with its draft, its log and any step on its way. The logo starts
 * a new view (059A HR-1) and with it an empty bar; leaving home or another account ends the
 * visit. It lives in the tab's memory only, under the conversation's visit. */
class HomeComposer {
  text = "";
  finding = false;
  selling = false;
  readonly sell = new SellChatMemory();
  /** 065B: the seller conversation that saves a private draft, when drafts are switched on. */
  readonly intake = new SellerIntake();
  /** The search whose answer may still change the page; back to all auctions ends it. */
  activeSearch: string | null = null;
  /** 065H: the words of a car turn just handed on, until the buyer types again, so a second
   * Enter before the bar clears does not send it twice. */
  sentCarTurn: string | null = null;
  /** 065H: a turn waits for the photo colours of the cars on screen; nothing else is sent meanwhile. */
  readingCars = false;
  /** The bar on screen, or null between a remount's two bars. */
  bar: MountedHomeBar | null = null;

  constructor(readonly activeView: number) {}

  /** Keeps the bar's draft, lock and view for a bar that remounts in its place. */
  keep(text: string, finding: boolean, selling: boolean): void {
    this.text = text;
    this.finding = finding;
    this.selling = selling;
  }

  /** The bar on screen from now on; the returned function lets it go. */
  attach(bar: MountedHomeBar): () => void {
    this.bar = bar;
    return () => {
      if (this.bar === bar) this.bar = null;
    };
  }

  /** The search `turnId` came back: unlock the bar, unless a newer search or a view change took
   * it over, which unlocks it itself. */
  settle(turnId: string): void {
    if (this.activeSearch !== turnId) return;
    this.unlock();
  }

  private unlock(): void {
    this.finding = false;
    this.bar?.setFinding(false);
  }

  /** 065A: no search on its way changes the page from now on, and the bar is free at once. */
  endSearch(): void {
    this.activeSearch = null;
    this.unlock();
  }

  /** A refused search's words come back to the bar, unless new ones were typed meanwhile. */
  restoreText(typed: string): void {
    this.text ||= typed;
    this.bar?.setText((draft) => draft || typed);
  }

  /** The sell chat took the bar's words `sent`; words typed since stay. */
  clearText(sent: string): void {
    if (this.text.trim() === sent) this.text = "";
    this.bar?.setText((draft) => (draft.trim() === sent ? "" : draft));
  }

  /** A refusal from the sell chat, for the bar on screen. */
  showSellProblem(problem: Problem): void {
    this.bar?.setNotice({ kind: "problem", problem, namespace: "sell_chat" });
  }
}

const composersOfVisits = new WeakMap<object, HomeComposer>();

function composerFor(visit: object | null, activeView: number): HomeComposer {
  const kept = visit && composersOfVisits.get(visit);
  if (kept?.activeView === activeView) return kept;
  const composer = new HomeComposer(activeView);
  if (visit) composersOfVisits.set(visit, composer);
  return composer;
}

/** 065A: whether the address asks for the sell view. Buy or the logo pressed in the sell view
 * starts a new view before the address drops `?sell`; that address no longer counts. */
function useSellAddress(activeView: number): boolean {
  const asked = useSearchParams().has(SELL_QUERY);
  const [spent, setSpent] = useState({ activeView, asked: false });
  let current = spent;
  if (spent.activeView !== activeView) current = { activeView, asked };
  else if (spent.asked && !asked) current = { activeView, asked: false };
  if (current !== spent) setSpent(current);
  return asked && !current.asked;
}

/** 059A HR-1: the logo starts the home page again from nothing: a new key drops its search, its
 * sell view, its notices and the browsing view's own state (an open panel, a later page). */
export function HomeSearch({ children, sellerDrafts = false }: { children: ReactNode; sellerDrafts?: boolean }) {
  const { activeView } = useConversation();
  const sellAddress = useSellAddress(activeView);
  return <HomeView key={activeView} sellAddress={sellAddress} sellerDrafts={sellerDrafts}>{children}</HomeView>;
}

/** HM-13 to HM-18: the home page's chat bar. Find sends the text to "find me a car"; the answer
 * replaces the browsing view (`children`), and the bar clears on submission. Spec 024: words about
 * selling one's own car, or a photo from the bar's icons, open the sell chat in its place, and
 * the bar then talks to it. Both live in the page only, so a reload brings the browsing view
 * back. Spec 049: each search is a turn of the buyer's conversation; a short message refines
 * the search on screen, and a search brought back from the history shows against today's cars. */
interface HomeViewProps {
  children: ReactNode;
  sellAddress: boolean;
  /** 065B: Sell talks to the seller conversation (`SELLER_DRAFTS_ENABLED`); otherwise to the sell chat. */
  sellerDrafts: boolean;
}

function HomeView({ children, sellAddress, sellerDrafts }: HomeViewProps) {
  const t = useTranslations();
  const router = useRouter();
  const { user, setUser } = useSession();
  const sessionLoading = user === undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  const conversation = useConversation();
  useTurnViewCapture();
  const references = useCarReferences();
  // 065H: leaving for a page other than home or a car ends the exploration. The address has
  // already changed when the page unmounts.
  useEffect(() => () => {
    if (!keepsExploration(window.location.pathname)) references.startOver("navigation");
  }, [references]);
  const [composer] = useState(() => composerFor(conversation.pageVisit, conversation.activeView));
  const [text, setText] = useState(composer.text);
  const [finding, setFinding] = useState(composer.finding);
  const { notice, setNotice, error } = useComposerNotice<Notice>(
    (item) => item.kind === "text" || item.kind === "problem",
  );
  const localSearch = useState<Search | null>(null);
  const [search, setSearch] = conversation.searchState ?? localSearch;
  const filterText = useFilterText();
  const [selling, setSelling] = useState(composer.selling);
  const sell = useSellChat(composer.sell);
  const intake = useSellerIntake(composer.intake);
  const [readingPlate, setReadingPlate] = useState(false);
  // 065D: once the draft is saved, every attach, camera photo and drop goes into its one queue.
  const addsDraftFiles = sellerDrafts && selling && intake.uploadQueue !== null;
  useMarkSelling(selling);
  useConversationSubject(selling ? null : { kind: "search", refining: !!continuedText(search) });
  useSearchRestorer(restore);
  // Wait for the owner view before sending a file to its document uploader.
  const addsDocuments = selling && canAttachDocuments(sell.listing);
  const documentsLoading = addsDocuments && sell.documentTarget !== sell.listing?.id;

  // A sell step may answer after a language switch: its outcome goes to the bar then on screen.
  const showSellProblem = (problem: Problem) => composer.showSellProblem(problem);

  /** SW-4: selling needs a session. Signed out, the thin card says so and nothing is sent;
   * 056 Demo B: the words come back in the bar after sign-in. */
  function canSell(words: string): boolean {
    if (!user) setNotice({ kind: "sign_in", text: words });
    return Boolean(user);
  }

  const keepForAccount = useReturnedIntent("sell", "/", {
    onReturned(redeemed) {
      if (redeemed.kind === "expired") {
        setNotice({ kind: "return_expired" });
        return;
      }
      setText(redeemed.intent.text ?? "");
      setNotice({ kind: "returned" });
    },
    // The words belonged to the account that signed in: nobody else sees them.
    onOwnerLeft() {
      setText("");
      setNotice(null);
    },
  });

  /** Google's window signed the visitor in here: the words stay in the bar, now the account's. */
  function signedInWithGoogle(signedIn: UserOut) {
    keepForAccount(signedIn.id);
    setUser(signedIn);
    setNotice({ kind: "returned" });
  }

  /** 065A: a search still on its way no longer changes the page once the sell view opens. */
  function openSellView() {
    composer.endSearch();
    setSearch(null);
    setSelling(true);
  }

  /** 065A: Sell opens the sell view, signed out too; words found to be about selling are its
   * first message, sent once. */
  function startSelling(words: string | null) {
    if (sellerDrafts) {
      openSellView();
      void afterIntakeStep(intake.start(words), words ?? "");
      return;
    }
    if (words) {
      void sellWith(words, words);
      return;
    }
    openSellView();
    if (!user) setNotice({ kind: "sign_in", text: "" });
  }

  /** 065B: the seller's words show in the conversation at once; a refusal brings them back to
   * the bar, unless new ones were typed meanwhile. */
  async function afterIntakeStep(step: Promise<Problem | null>, typed: string) {
    const problem = await step;
    if (!problem) return;
    composer.restoreText(typed);
    showSellProblem(problem);
  }

  /** SW-11: on a refusal the typed text stays in the bar; the chat keeps its draft. After back
   * to all auctions the step's outcome is no longer the bar's business. */
  async function afterSellStep(step: Promise<Problem | null>, sent: string) {
    const isCurrent = composer.sell.claimChat();
    const problem = await step;
    if (!isCurrent()) return;
    if (problem) showSellProblem(problem);
    else composer.clearText(sent);
  }

  /** SW-4: the same words are the sell chat's first message. */
  async function sellWith(words: string, typed: string) {
    if (!canSell(words)) {
      setText((draft) => draft || typed);
      return;
    }
    openSellView();
    const problem = await sell.sendMessage(words);
    if (problem) {
      composer.restoreText(typed);
      showSellProblem(problem);
    }
  }

  useEffect(() => composer.keep(text, finding, selling), [composer, text, finding, selling]);
  useEffect(() => composer.attach({ setText, setFinding, setNotice }), [composer, setNotice]);

  // A Sell on its way reaches this bar's latest functions, as `useSearchRestorer` does.
  const latest = useRef({ startSelling, leaveSellView, selling });
  useEffect(() => {
    latest.current = { startSelling, leaveSellView, selling };
  });
  useEffect(
    () => conversation.workspace.subscribe((event) => {
      if (event.kind === "sell") latest.current.startSelling(event.words);
    }),
    [conversation.workspace],
  );

  // 065A: `?sell` opens the sell view once the session is known; Back off that address closes it.
  const sellAddressSeen = useRef(false);
  useEffect(() => {
    if (sessionLoading) return;
    const { selling: open, startSelling: start, leaveSellView: leave } = latest.current;
    if (sellAddress && !open) start(null);
    else if (!sellAddress && sellAddressSeen.current && open) leave();
    sellAddressSeen.current = sellAddress;
  }, [sellAddress, sessionLoading]);

  function restore(action: SearchAction) {
    if (finding) return;
    setNotice(null);
    if ("kind" in action) {
      void find(action.searchText, "restore", action.previousMatch);
    } else {
      void find(action.text, "choice", action.previousMatch);
    }
  }

  /** `continued`: the words a typed refinement adds to, which may be an open question's.
   * 065A: a submitted turn is announced before it is added, while the page still shows the view
   * the buyer sent from; adding it opens the conversation. */
  async function find(
    words: string,
    mode: "typed" | "choice" | "restore" | "remove",
    previousMatch: string | null,
    continued: string | null = previousMatch,
    announcedTurnId: string | null = null,
  ) {
    const searchText = mode === "typed" && continued ? refinedSearchText(continued, words) : words;
    const errorKey = textProblem(searchText, FIND_LIMITS);
    if (errorKey) {
      setNotice({ kind: "text", key: errorKey });
      return;
    }
    if (mode === "typed") setText("");
    const turn: SearchTurn = {
      kind: "search", id: announcedTurnId ?? newTurnId(), text: words, status: "pending",
      searchText, previousMatch, filters: null, count: null,
    };
    const submitted = mode === "typed" || mode === "choice";
    if (submitted) {
      if (!announcedTurnId) conversation.workspace.emit({ kind: "submit", turnId: turn.id, viewGeneration: conversation.activeView, words });
      conversation.addTurn(turn);
    }
    composer.activeSearch = turn.id;
    // A second Enter before the bar re-renders locked must not send the search again.
    composer.finding = true;
    // HR-3: after the logo, a late reply settles its turn and changes nothing else.
    const viewIsCurrent = conversation.claimActiveView();
    const stillActive = () => composer.activeSearch === turn.id && viewIsCurrent();
    setFinding(true);
    // From here on the bar on screen may be a remounted one: `composer.bar`.
    let answer: FindOut;
    try {
      answer = await findCars(searchText);
    } catch (error) {
      if (submitted) conversation.updateTurn(turn.id, () => ({ ...turn, status: "failed" }));
      if (!stillActive()) return;
      if (mode === "typed") composer.restoreText(text);
      composer.bar?.setNotice({ kind: "problem", problem: problemOf(error), namespace: "find" });
      return;
    } finally {
      composer.settle(turn.id);
    }
    if (answer.intent !== "sell") {
      const { filters, criteria, clarification, notices, alternatives } = answer;
      if (submitted) {
        conversation.updateTurn(turn.id, () => ({
          ...turn, status: "found", filters, criteria, clarification, notices, alternatives, count: answer.results.length,
          summary: summaryOf(answer),
        }));
      }
      // Back to all auctions leaves the turn in history but ends this search.
      if (!stillActive()) return;
      const matched = answer.results.length > 0 && !clarification;
      const matchingText = matched ? searchText : previousMatch;
      // 063C: a question or an empty answer leaves its words open for a typed reply.
      const pendingText = matched ? null : searchText;
      const shown = mode === "typed" ? withLastCars(answer, search) : answer;
      const expanded = shown !== answer && search?.kind === "found" && search.expanded;
      setSearch({ kind: "found", answer: shown, matchingText, pendingText, expanded });
      conversation.setPane("page");
      return;
    }
    // Spec 049 §7: the sell chat keeps its own messages, apart from the buyer's.
    conversation.removeTurn(turn.id);
    if (mode !== "typed" || !stillActive()) return;
    conversation.workspace.emit({ kind: "sell", words });
  }

  function submit() {
    submitWords(text);
  }

  /** The bar's text, or a suggestion's words, which take exactly the same path (061E U4.1). */
  function submitWords(typed: string) {
    // 065A: an empty bar sends nothing, and a search on its way is not sent twice.
    if (typed.trim() === "" || composer.finding || composer.readingCars || typed.trim() === composer.sentCarTurn) return;
    setNotice(null);
    const found = textProblem(typed, FIND_LIMITS);
    if (found) {
      setNotice({ kind: "text", key: found });
      return;
    }
    const words = typed.trim();
    if (selling && sellerDrafts) {
      setText("");
      void afterIntakeStep(intake.submit(words), words);
      return;
    }
    if (selling) {
      if (canSell(words)) void afterSellStep(sell.sendMessage(words), words);
      return;
    }
    // 065G, 065H: the turn is announced first, so the view is captured before anything on the
    // page moves, then routed against that view. Every path below sends it once, under this id.
    const turnId = newTurnId();
    conversation.workspace.emit({ kind: "submit", turnId, viewGeneration: conversation.activeView, words });
    if (references.takeTypedReply(words, turnId)) {
      composer.sentCarTurn = words;
      setText("");
      return;
    }
    const view = turnView(turnId);
    const unread = view ? references.colourEvidenceToRead(turnId, words, view, conversation.viewedCars) : [];
    if (view && unread.length > 0) {
      void routeAfterReading(unread, turnId, words, view);
      return;
    }
    routeSent(turnId, words, view);
  }

  /** 065H: the words name a colour, and some cards on screen show only their registry colour.
   * Their photo colours are read first, in one request, so a conflict is asked about. */
  async function routeAfterReading(unread: string[], turnId: string, words: string, view: TurnView) {
    composer.readingCars = true;
    composer.sentCarTurn = words;
    setText("");
    setNotice({ kind: "reading_cars" });
    const current = await references.readColourEvidence(unread);
    composer.readingCars = false;
    composer.sentCarTurn = null;
    if (!current) return;
    setNotice(null);
    routeSent(turnId, words, view);
  }

  function routeSent(turnId: string, words: string, view: TurnView | null) {
    const decision = view && references.route(turnId, words, view, conversation.viewedCars);
    if (decision && view && sendCarTurn(decision, view)) return;
    // Find and sell turns started a new exploration already; Find still decides a sale (spec 024).
    const searched = decision?.route === "find" || decision?.route === "sell";
    if (!searched) references.startOver("search");
    sendWithoutCar(words, turnId, searched);
  }

  /** 065H: a turn about shown cars goes to whoever answers or bids (065I, 065J), and a
   * clarification is offered only when someone takes its turn. False leaves it to the earlier
   * paths, so nothing goes unanswered: "compare these two" with no car on screen still compares
   * the last two cars opened (§7). */
  function sendCarTurn(decision: RoutingDecision, view: TurnView): boolean {
    if (decision.route === "clarify") {
      const nothingToCompare = decision.clarification?.intent === "compare" && decision.listingIds.length === 0;
      if (nothingToCompare) return false;
      if (!decision.clarification || !references.takes(decision.clarification.intent)) return false;
      setNotice({ kind: "reference", decision, view });
    } else if (!references.deliver(decision)) {
      return false;
    }
    composer.sentCarTurn = decision.words;
    setText("");
    return true;
  }

  /** The buyer clicked one of a clarification's cars. A car no longer among the search's results
   * is refused; the answer or the bid checks the listing itself. */
  function chooseCar(decision: RoutingDecision, view: TurnView, listingId: string) {
    const results = search?.kind === "found" ? [...search.answer.results, ...search.answer.more].map(({ listing }) => listing.id) : null;
    const available = results ?? decision.listingIds;
    const chosen = references.choose(decision.turnId, listingId, available);
    if (chosen.route === "clarify") setNotice({ kind: "reference", decision: chosen, view });
    else if (references.deliver(chosen)) setNotice(null);
  }

  /** The paths from before 065H: §7's comparison of the last two cars opened, or a search;
   * `searched` when the words asked for one, so no comparison is read into them. */
  function sendWithoutCar(words: string, turnId: string, searched: boolean) {
    const intent = searched ? "ordinary" : comparisonIntent(words, conversation.viewedCars);
    if (intent === "clarify") {
      setNotice({ kind: "unclear" });
      return;
    }
    if (intent === "compare") {
      compare(words, false);
      return;
    }
    if (isRefinement(words)) void find(words, "typed", search?.matchingText ?? null, continuedText(search, words), turnId);
    else void find(words, "typed", null, null, turnId);
  }

  /** §7: an explicit comparison, from the public facts of the last two cars opened, private.
   * `announce`: the comparison button sends the turn; a typed one was announced already. */
  function compare(words: string, announce = true) {
    const { turn, inChat } = conversation.compare(words, announce);
    setText("");
    setNotice(inChat ? null : { kind: "comparison", turn });
  }

  /** SW-3, SW-14: files from the attach or camera icon. 065D: a saved draft takes them all;
   * before it, one photo is read for its plate. */
  function chooseFiles(files: File[]) {
    setNotice(null);
    if (addsDraftFiles) {
      intake.addFiles(files);
      return;
    }
    const [file] = files;
    if (addsDocuments) {
      sell.files.current?.addDocuments([file]);
      return;
    }
    const refused = fileProblem(file, PLATE_PHOTO_RULES);
    if (refused) {
      setNotice({ kind: "problem", problem: { status: 0, code: refused, request_id: null }, namespace: "sell_chat" });
      return;
    }
    if (!canSell(text.trim())) return;
    if (sellerDrafts) {
      void sellWithPlatePhoto(file);
      return;
    }
    openSellView();
    const words = text.trim();
    void afterSellStep(sell.sendPhoto(file, words), words);
  }

  /** Spec 024 SL-9 in the seller conversation: the plate read from a photo, with the words in
   * the bar, is the seller's message. The photo is not kept. */
  async function sellWithPlatePhoto(photo: File) {
    const words = text.trim();
    setReadingPlate(true);
    try {
      const { plate } = await readPlatePhoto(photo);
      if (!plate) {
        setNotice({ kind: "problem", problem: { status: 0, code: "plate_not_read", request_id: null }, namespace: "sell_chat" });
        return;
      }
      const message = words ? `${plate} ${words}` : plate;
      setText("");
      if (selling) void afterIntakeStep(intake.submit(message), message);
      else startSelling(message);
    } catch (error) {
      setNotice({ kind: "problem", problem: problemOf(error), namespace: "sell_chat" });
    } finally {
      setReadingPlate(false);
    }
  }

  function leaveSellView() {
    composer.endSearch();
    setSearch(null);
    setSelling(false);
    sell.reset();
    intake.leave();
    setText("");
    setNotice(null);
  }

  function backToAllAuctions() {
    leaveSellView();
    inputRef.current?.focus();
    if (sellAddress) router.replace("/");
  }

  function removeFilter(filter: string) {
    if (!search || finding) return;
    const current = search.kind === "found" ? search.answer : search;
    const filters = { ...current.filters };
    delete filters[filter as keyof FindFilters];
    const criteria = search.kind === "found" ? search.answer.criteria ?? [] : [];
    // P returns family both as a flag and a criterion. Replay it once, keeping any separate seat limit.
    const hadFamily = search.kind === "found" && search.answer.family === true;
    const family = hadFamily && filter !== "family";
    if (hadFamily && !family && filters.min_seats === FAMILY_CAR_SEATS) delete filters.min_seats;
    const remaining = criteria.filter(({ key }) => key !== filter && !(hadFamily && key === "family"));
    const words = filterText(filters, remaining.map(({ label }) => label), family);
    if (!words) setSearch(null);
    else if (remaining.length || family) void find(words, "remove", null);
    else setSearch({ kind: "narrowed", filters, matchingText: words });
  }

  const sellPending = sell.pending !== null || intake.reading || readingPlate;
  const pendingMessage = finding
    ? t("find.finding")
    : sell.pending === "photo" || readingPlate
      ? t("sell_chat.reading_photo")
      : t("sell_chat.sending");
  const bar = selling ? "sell_chat" : "find";

  return (
    <>
      <SkipToChatBar label={t("chat.skip_to_bar")} />
      {selling && sellerDrafts ? (
        <SellerIntakeView intake={intake} onBack={backToAllAuctions} />
      ) : selling ? (
        <SellChat chat={sell} onBack={backToAllAuctions} onProblem={showSellProblem} />
      ) : search ? (
        <SearchResults
          search={search}
          onChoose={(choice) => restore({ ...choice, previousMatch: search.matchingText })}
          onRemoveFilter={removeFilter}
          onBack={backToAllAuctions}
          onShowMore={() => search.kind === "found" && setSearch({ ...search, expanded: true })}
        />
      ) : (
        children
      )}
      <ChatBar
        label={t(`${bar}.label`)}
        placeholder={t(`${bar}.placeholder`)}
        narrowPlaceholder={selling ? undefined : t("find.placeholder_short")}
        submitLabel={t(`${bar}.submit`)}
        maxLength={FIND_LIMITS.max}
        text={text}
        onTextChange={(typed) => {
          composer.sentCarTurn = null;
          setText(typed);
        }}
        onSubmit={submit}
        onCompare={selling ? undefined : compare}
        suggestions={!selling && !search && !sessionLoading && <SearchSuggestions onPick={submitWords} />}
        pending={finding || sellPending}
        disabled={sessionLoading}
        pendingMessage={pendingMessage}
        notice={notice && <NoticeText notice={notice} onGoogleSignIn={signedInWithGoogle} onChooseCar={chooseCar} />}
        error={error}
        onCloseNotice={() => {
          if (notice?.kind === "reference") references.dropChoice();
          setNotice(null);
        }}
        inputRef={inputRef}
        tools={
          <AttachButtons
            attachLabel={
              addsDraftFiles ? t("sell_uploads.add") : addsDocuments ? t("sell_chat.attach_document") : t("sell_chat.attach")
            }
            cameraLabel={t("sell_chat.camera")}
            accept={(addsDraftFiles || addsDocuments ? DOCUMENT_RULES : PLATE_PHOTO_RULES).types}
            multiple={addsDraftFiles}
            // A draft's files keep going in while the conversation reads the seller's words.
            disabled={sessionLoading || finding || documentsLoading || (sellPending && !addsDraftFiles)}
            onFiles={chooseFiles}
          />
        }
      />
      {(addsDocuments || addsDraftFiles) && <DocumentConsent />}
    </>
  );
}

interface NoticeTextProps {
  notice: Notice;
  onGoogleSignIn: (user: UserOut) => void;
  onChooseCar: (decision: RoutingDecision, view: TurnView, listingId: string) => void;
}

function NoticeText({ notice, onGoogleSignIn, onChooseCar }: NoticeTextProps) {
  const t = useTranslations();
  const locale = useLocale();
  switch (notice.kind) {
    case "text":
      return t(`field_errors.${notice.key}`);
    case "problem":
      return <FindProblem problem={notice.problem} namespace={notice.namespace} />;
    case "sign_in": {
      const intent = notice.text ? ({ action: "sell", locale, text: notice.text } as const) : null;
      return (
        <div className="flex flex-col gap-3">
          <p role="alert">
            {t.rich("sell_chat.sign_in", {
              link: (chunks) => (
                <ReturnLink intent={intent} next="/">
                  {chunks}
                </ReturnLink>
              ),
            })}
          </p>
          <GoogleButton onSignedIn={onGoogleSignIn} />
        </div>
      );
    }
    case "returned":
      return <p role="status">{t("sell_chat.return_review")}</p>;
    case "return_expired":
      return <p role="status">{t("auth.return_expired")}</p>;
    case "unclear":
      return <p role="alert">{t("conversation.comparison_unclear")}</p>;
    case "comparison":
      return <ComparisonReply turn={notice.turn} />;
    case "reading_cars":
      return <p role="status">{t("references.reading")}</p>;
    case "reference":
      return (
        <ReferenceChoice
          decision={notice.decision}
          view={notice.view}
          onChoose={(listingId) => onChooseCar(notice.decision, notice.view, listingId)}
        />
      );
  }
}
