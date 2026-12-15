import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VisibleCars } from "@/components/card/visible-cars";
import { useCarReferences, type CarReferences } from "@/components/conversation/car-references";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { TurnReply } from "@/components/conversation/TurnReply";
import type { TurnView } from "@/components/conversation/turn-views";
import { SessionProvider, useSession, type Session } from "@/components/session/SessionProvider";
import { askQuestion, getCurrentSession, getListing, listRecentQuestions } from "@/lib/api/listing-browser";
import { ApiError } from "@/lib/api/request";
import type { ListingDetailOut, ListingFactOut, QuestionOut, SentenceOut, SessionCheck, UserOut } from "@/lib/api/types";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { liveListing, question, SELLER } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { DETAIL_TIMEOUT_MS } from "./ask-car";
import { useShownCarAnswers } from "./useShownCarAnswers";

vi.mock("@/lib/api/listing-browser", async (original) => ({
  ...(await original<typeof import("@/lib/api/listing-browser")>()),
  getListing: vi.fn(),
  getCurrentSession: vi.fn(),
  askQuestion: vi.fn(),
  listRecentQuestions: vi.fn(),
}));

vi.mock("@/components/auth/GoogleButton", () => ({
  GoogleButton: ({ onSignedIn }: { onSignedIn: (user: UserOut) => void }) =>
    <button onClick={() => onSignedIn(BUYER)}>Google</button>,
}));

const NOW = Date.parse("2026-12-15T18:00:00Z");
const TOYOTA = "00000000-0000-4000-8000-000000000001";
const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const KIA = "00000000-0000-4000-8000-000000000003";
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "he" };

const HEADLIGHTS_FACT = "f1000000-0000-4000-8000-000000000001";
const SEATS_FACT = "f1000000-0000-4000-8000-000000000002";

function fact(id: string, name: string, value: ListingFactOut["value"]): ListingFactOut {
  return { id, source: "registry", name, value, as_of: "2026-12-01" };
}

function listingOf(id: string, title: string, changes: Partial<ListingDetailOut> = {}): ListingDetailOut {
  const base = liveListing(NOW) as ListingDetailOut;
  return {
    ...base,
    id,
    title: { he: title, en: title },
    title_source: { he: "manual", en: "manual" },
    documents: [],
    badges: [],
    facts: [],
    ...changes,
  };
}

const LISTINGS: Record<string, ListingDetailOut> = {
  [TOYOTA]: listingOf(TOYOTA, "טויוטה קורולה 2019", {
    facts: [fact(HEADLIGHTS_FACT, "safety.automatic_headlights", true), fact("f1000000-0000-4000-8000-000000000003", "seats", 5)],
  }),
  [MITSUBISHI]: listingOf(MITSUBISHI, "מיצובישי אאוטלנדר 2018", { facts: [fact(SEATS_FACT, "seats", 7)] }),
  [KIA]: listingOf(KIA, "קיה פיקנטו 2021"),
};

/** What 065G freezes at send: the home carousel, right to left. */
function homeView(turnId: string): TurnView {
  const cards = [
    { listingId: TOYOTA, name: "טויוטה קורולה", year: 2019, colour: "כחול כהה מטלי", price: 85_000, left: 600 },
    { listingId: MITSUBISHI, name: "מיצובישי אאוטלנדר", year: 2018, colour: "לבן שנהב", price: 95_000, left: 300 },
    { listingId: KIA, name: "קיה פיקנטו", year: 2021, colour: "אדום", price: 60_000, left: 0 },
  ];
  const visible: VisibleCars = {
    viewGeneration: 1,
    direction: "rtl",
    occurrences: cards.map(({ left, ...car }, index) => ({
      ...car,
      position: index + 1,
      section: "carousel",
      bounds: { top: 0, left, width: 280, height: 320 },
      slide: null,
    })),
    listingIds: cards.map((car) => car.listingId),
    overflow: false,
  };
  return { turnId, visible, activeResults: [], focusedListingId: null, lastResolvedId: null };
}

let sent = 0;

/** The buyer sends `words` from home: 065H routes them against the frozen view and hands a car
 * turn to its handler, as HomeSearch does. */
function send(references: () => CarReferences, words: string): RoutingDecision {
  sent += 1;
  const turnId = `turn-${sent}`;
  let decision!: RoutingDecision;
  act(() => {
    decision = references().route(turnId, words, homeView(turnId), []);
    references().deliver(decision);
  });
  return decision;
}

/** The conversation's turns about shown cars, each with its reply, as the transcript shows them. */
function Conversation({ onReferences }: { onReferences: (references: CarReferences) => void }) {
  useShownCarAnswers();
  onReferences(useCarReferences());
  const { turns } = useConversation();
  return (
    <ol>
      {turns.map((turn) => (
        <li key={turn.id} data-testid={turn.id}>
          <TurnReply turn={turn} onRestore={vi.fn()} />
        </li>
      ))}
    </ol>
  );
}

function renderConversation(options: { user?: UserOut | null; locale?: "he" | "en" } = {}) {
  let current: CarReferences | null = null;
  renderInApp(
    <ConversationProvider>
      <Conversation onReferences={(references) => (current = references)} />
    </ConversationProvider>,
    { user: BUYER, locale: "he", ...options },
  )
  return () => current!;
}

function sentence(text: string, quote: string, citation: Partial<SentenceOut["citations"][number]> = {}): SentenceOut {
  return { text, citations: [{ source_id: "chunk:c1", kind: "document", scope: "listing", quote, ...citation }] };
}

function answer(listingId: string, text: string, changes: Partial<QuestionOut>): QuestionOut {
  return {
    ...question({ id: `q-${listingId}-${text.length}`, text, language: "he", createdAt: new Date(NOW).toISOString(), status: "answered", asker: BUYER }),
    listing_id: listingId,
    ...changes,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}

function renderWithSession() {
  const initial = deferred<SessionCheck>();
  vi.mocked(getCurrentSession).mockReturnValueOnce(initial.promise);
  let current!: CarReferences;
  let change!: Session["setUser"];
  function Buyer() {
    const { setUser } = useSession();
    useEffect(() => { change = setUser; }, [setUser]);
    return <Conversation onReferences={(references) => (current = references)} />;
  }
  renderInApp(<SessionProvider><ConversationProvider><Buyer /></ConversationProvider></SessionProvider>);
  return {
    references: () => current,
    check: async (user: UserOut | null) => {
      await act(async () => initial.resolve({ user, googleSignIn: "enabled" }));
    },
    change: (user: UserOut | null) => change(user),
  };
}

beforeEach(() => {
  vi.mocked(getListing).mockImplementation(async (listingId) => {
    const listing = LISTINGS[listingId];
    if (!listing) throw new ApiError({ status: 404, code: "listing_not_found", request_id: null });
    return listing;
  });
  vi.mocked(listRecentQuestions).mockResolvedValue({ page: { items: [], page: 1, page_size: 20, total: 0 }, serverNow: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("065I I1: answers about a car in view, without leaving the results", () => {
  it("asks the blue Toyota once, with the buyer's exact words, and shows its sources in place", async () => {
    const words = "לרכב הכחול יש אורות אוטומטיים?";
    vi.mocked(askQuestion).mockResolvedValue(answer(TOYOTA, words, {
      sentences: [sentence("כן, לרכב יש תאורה אוטומטית.", "Automatic headlights", { source_id: `fact:${HEADLIGHTS_FACT}`, kind: "fact", scope: "model" })],
    }));
    const answers = renderConversation();
    const startAddress = window.location.href;

    const decision = send(answers, words);
    // Local feedback before any reply.
    expect(within(screen.getByTestId(decision.turnId)).getByRole("status")).toHaveTextContent("מחפשים תשובה במקורות של המודעה");

    const reply = within(screen.getByTestId(decision.turnId));
    expect(await reply.findByTestId("answer-car")).toHaveAttribute("data-listing-id", TOYOTA);
    expect(reply.getByTestId("answer-car")).toHaveTextContent("טויוטה קורולה 2019");
    expect(reply.getByTestId("cited-answer")).toHaveTextContent("כן, לרכב יש תאורה אוטומטית.");
    expect(reply.getByTestId("cited-fact")).toHaveTextContent("תאורה אוטומטית בנסיעה קדימה: כן");
    expect(reply.getByText("על הדגם, לא על הרכב הזה")).toBeInTheDocument();
    expect(getListing).toHaveBeenCalledExactlyOnceWith(TOYOTA, expect.any(AbortSignal));
    expect(askQuestion).toHaveBeenCalledExactlyOnceWith(TOYOTA, words);
    expect(window.location.href).toBe(startAddress);
  });

  it("answers no with its quote intact, and an unknown as forwarded to the seller", async () => {
    const quote = "אין בקרה אוטומטית של האורות הגבוהים";
    vi.mocked(askQuestion)
      .mockResolvedValueOnce(answer(TOYOTA, "a", { sentences: [sentence("לא, אין שליטה אוטומטית באורות הגבוהים.", quote)] }))
      .mockResolvedValueOnce(answer(KIA, "b", { status: "not_provided" }));
    const answers = renderConversation();

    const no = send(answers, "לטויוטה יש שליטה אוטומטית באורות גבוהים?");
    const unknown = send(answers, "לאדומה יש תאורה אוטומטית?");

    expect(await within(screen.getByTestId(no.turnId)).findByText(quote)).toBeInTheDocument();
    const unknownReply = within(screen.getByTestId(unknown.turnId));
    expect(await unknownReply.findByText("אין מידע במודעה. נשלח למוכר.")).toBeInTheDocument();
    expect(unknownReply.queryByTestId("cited-answer")).toBeNull();
    expect(vi.mocked(askQuestion).mock.calls.map(([listingId]) => listingId)).toEqual([TOYOTA, KIA]);
  });

  it("answers the seat count, then a pronoun follow-up about the same car and nothing more", async () => {
    vi.mocked(askQuestion)
      .mockResolvedValueOnce(answer(MITSUBISHI, "a", {
        sentences: [sentence("ברכב 7 מושבים.", "7", { source_id: `fact:${SEATS_FACT}`, kind: "fact" })],
      }))
      .mockResolvedValueOnce(answer(MITSUBISHI, "b", { status: "not_provided" }));
    const answers = renderConversation();

    const seats = send(answers, "כמה מושבים יש למיצובישי?");
    expect(await within(screen.getByTestId(seats.turnId)).findByTestId("cited-fact")).toHaveTextContent("מושבים: 7");

    const followUp = send(answers, "ויש לו אורות גבוהים אוטומטיים?");
    expect(followUp).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });
    await within(screen.getByTestId(followUp.turnId)).findByText("אין מידע במודעה. נשלח למוכר.");
    // The follow-up is asked as typed: no earlier answer rides along as evidence.
    expect(vi.mocked(askQuestion).mock.calls).toEqual([
      [MITSUBISHI, "כמה מושבים יש למיצובישי?"],
      [MITSUBISHI, "ויש לו אורות גבוהים אוטומטיים?"],
    ]);
  });

  it("names the car in English too", async () => {
    vi.mocked(askQuestion).mockResolvedValue(answer(KIA, "a", { language: "en", status: "not_provided" }));
    const answers = renderConversation({ locale: "en", user: { ...BUYER, locale: "en" } });
    const decision = send(answers, "does the red one have automatic headlights?");
    const reply = within(screen.getByTestId(decision.turnId));
    expect(await reply.findByTestId("answer-car")).toHaveTextContent("Asking about קיה פיקנטו 2021");
    expect(reply.getByText("This listing doesn't say. Sent to the seller.")).toBeInTheDocument();
  });
});

describe("065I I2: replies stay with their turn and every rule of the car page holds", () => {
  it("Q-1: inline Google sign-in keeps the original car and words until an explicit Ask", async () => {
    const session = renderWithSession();
    await session.check(null);
    const words = "does the Toyota have a camera?";
    const original = send(session.references, words);
    const reply = within(screen.getByTestId(original.turnId));
    await reply.findByRole("link", { name: "Sign in to ask a question" });
    send(session.references, "does the red car have a sunroof?");
    await userEvent.click(reply.getByRole("button", { name: "Google" }));
    expect(reply.queryByRole("link")).toBeNull();
    expect(reply.getByTestId("answer-car")).toHaveAttribute("data-listing-id", TOYOTA);
    expect(askQuestion).not.toHaveBeenCalled();

    vi.mocked(askQuestion).mockResolvedValueOnce(answer(TOYOTA, words, { status: "not_provided" }));
    await userEvent.dblClick(reply.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(askQuestion).toHaveBeenCalledExactlyOnceWith(TOYOTA, words));
    expect(getListing).toHaveBeenCalledTimes(3);
    expect(reply.queryByRole("button", { name: "Ask" })).toBeNull();
  });

  it.each(["logout", "switch", "sign back in"])("Q-1: cancels a delayed question on %s", async (change) => {
    const session = renderWithSession();
    await session.check(BUYER);
    const detail = deferred<ListingDetailOut>();
    vi.mocked(getListing).mockReturnValueOnce(detail.promise);
    send(session.references, "does the Toyota have a camera?");
    expect(getListing).toHaveBeenCalledOnce();
    act(() => {
      session.change(null);
      if (change === "switch") session.change({ ...BUYER, id: "another-buyer" });
      if (change === "sign back in") session.change(BUYER);
    });
    await act(async () => detail.resolve(LISTINGS[TOYOTA]));
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])("Q-1: an unknown session resolving %s the read never authorizes a write", async (when) => {
    const session = renderWithSession();
    const detail = deferred<ListingDetailOut>();
    vi.mocked(getListing).mockReturnValueOnce(detail.promise);
    send(session.references, "does the Toyota have a camera?");
    if (when === "before") await session.check(BUYER);
    await act(async () => detail.resolve(LISTINGS[TOYOTA]));
    if (when === "after") await session.check(BUYER);
    expect(screen.getByRole("button", { name: "Ask" })).toBeInTheDocument();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it("Q-1: a stalled read offers retry and its late result cannot send a second question", async () => {
    vi.useFakeTimers();
    const detail = deferred<ListingDetailOut>();
    vi.mocked(getListing).mockReturnValueOnce(detail.promise);
    const words = "does the Toyota have a camera?";
    send(renderConversation(), words);
    await act(async () => vi.advanceTimersByTimeAsync(DETAIL_TIMEOUT_MS));
    expect(vi.mocked(getListing).mock.calls[0][1]?.aborted).toBe(true);
    expect(askQuestion).not.toHaveBeenCalled();
    vi.mocked(askQuestion).mockResolvedValueOnce(answer(TOYOTA, words, { status: "not_provided" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "לנסות שוב" })); });
    await act(async () => detail.resolve(LISTINGS[TOYOTA]));
    expect(askQuestion).toHaveBeenCalledExactlyOnceWith(TOYOTA, words);
  });

  it("DJ-7: a stalled comparison read leaves the readable listings in order", async () => {
    vi.useFakeTimers();
    const references = renderConversation();
    vi.mocked(getListing).mockReturnValueOnce(deferred<ListingDetailOut>().promise);
    act(() => {
      references().deliver({ route: "compare", listingIds: [KIA, MITSUBISHI, TOYOTA], words: "compare", clarification: null, turnId: "slow", explorationId: 0 });
    });
    await act(async () => vi.advanceTimersByTimeAsync(DETAIL_TIMEOUT_MS));
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["מיצובישי אאוטלנדר 2018", "טויוטה קורולה 2019"]);
    expect(screen.getByText("לא ניתן היה לקרוא רכב אחד, והוא לא נכלל.")).toBeInTheDocument();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it("attaches the older reply to its own turn when it arrives last, and moves no focus", async () => {
    const first = deferred<QuestionOut>();
    const second = deferred<QuestionOut>();
    vi.mocked(askQuestion).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const answers = renderConversation();

    const older = send(answers, "לטויוטה יש מצלמה?");
    const newer = send(answers, "כמה מושבים יש למיצובישי?");
    await waitFor(() => expect(askQuestion).toHaveBeenCalledTimes(2));

    await act(async () => second.resolve(answer(MITSUBISHI, "b", { sentences: [sentence("שבעה מושבים.", "7 seats")] })));
    await act(async () => first.resolve(answer(TOYOTA, "a", { sentences: [sentence("יש מצלמה.", "reverse camera")] })));

    expect(within(screen.getByTestId(older.turnId)).getByTestId("answer-car")).toHaveAttribute("data-listing-id", TOYOTA);
    expect(within(screen.getByTestId(older.turnId)).getByText("יש מצלמה.")).toBeInTheDocument();
    expect(within(screen.getByTestId(newer.turnId)).getByTestId("answer-car")).toHaveAttribute("data-listing-id", MITSUBISHI);
    expect(within(screen.getByTestId(newer.turnId)).queryByText("יש מצלמה.")).toBeNull();
    // The older reply moved no focus: "it" is still the newer car.
    expect(send(answers, "ויש לו וו גרירה?")).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });
  });

  it.each([
    ["a closed car", { status: "closed" as const }, BUYER, "אי אפשר לשאול כאן על הרכב הזה."],
    ["the buyer's own car", {}, { ...BUYER, id: SELLER.id }, "ניהול המודעה שלך"],
    ["a guest", {}, null, "צריך להתחבר כדי לשאול שאלה"],
  ])("sends nothing about %s", async (_, changes, user, shown) => {
    LISTINGS[KIA] = listingOf(KIA, "קיה פיקנטו 2021", changes);
    const answers = renderConversation({ user });
    const decision = send(answers, "לאדומה יש תאורה אוטומטית?");

    expect(await within(screen.getByTestId(decision.turnId)).findByText(shown, { exact: false })).toBeInTheDocument();
    expect(askQuestion).not.toHaveBeenCalled();
    LISTINGS[KIA] = listingOf(KIA, "קיה פיקנטו 2021");
  });

  it("shows a failed answer as failed, never as sent to the seller, and asks again only on Try again", async () => {
    vi.mocked(askQuestion)
      .mockResolvedValueOnce(answer(TOYOTA, "a", { status: "failed" }))
      .mockResolvedValueOnce(answer(TOYOTA, "a", { status: "not_provided" }));
    const answers = renderConversation();
    const decision = send(answers, "לטויוטה יש מצלמה?");
    const reply = within(screen.getByTestId(decision.turnId));

    expect(await reply.findByRole("alert")).toHaveTextContent("לא הצלחנו להכין תשובה");
    expect(reply.queryByText(/נשלח למוכר/)).toBeNull();
    expect(askQuestion).toHaveBeenCalledOnce();

    await userEvent.click(reply.getByRole("button", { name: "לנסות שוב" }));
    expect(await reply.findByText("אין מידע במודעה. נשלח למוכר.")).toBeInTheDocument();
    expect(askQuestion).toHaveBeenCalledTimes(2);
  });

  it("looks up a reply that never came instead of asking twice", async () => {
    const words = "לטויוטה יש מצלמה?";
    vi.mocked(askQuestion).mockRejectedValue(new ApiError({ status: 0, code: "network_error", request_id: null }));
    vi.mocked(listRecentQuestions).mockResolvedValue({
      page: { items: [answer(TOYOTA, words, { text: words, created_at: new Date(NOW + 1).toISOString(), status: "not_provided" })], page: 1, page_size: 20, total: 1 },
      serverNow: NOW + 1,
    });
    const answers = renderConversation();
    const decision = send(answers, words);

    expect(await within(screen.getByTestId(decision.turnId)).findByText("אין מידע במודעה. נשלח למוכר.")).toBeInTheDocument();
    expect(askQuestion).toHaveBeenCalledOnce();
  });

  it("compares two cars in the order named, marking what a listing does not state", async () => {
    const answers = renderConversation();
    const decision = send(answers, "תשווה בין השניים הראשונים");
    expect(decision).toMatchObject({ route: "compare", listingIds: [TOYOTA, MITSUBISHI] });

    const table = await within(screen.getByTestId(decision.turnId)).findByRole("table");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["טויוטה קורולה 2019", "מיצובישי אאוטלנדר 2018"]);
    const row = (label: string) => within(table).getByRole("rowheader", { name: new RegExp(label) }).closest("tr")!;
    expect(within(row("מושבים")).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["5", "7"]);
    expect(within(row("תאורה אוטומטית")).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["כן", "לא צוין"]);
    expect(within(row("שליטה אוטומטית באורות גבוהים")).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["לא צוין", "לא צוין"]);
    expect(row("תאורה אוטומטית")).toHaveTextContent("על הדגם, לא על הרכב הזה");
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it("leaves out a car that can no longer be read, and says so", async () => {
    const answers = renderConversation();
    const removed = "00000000-0000-4000-8000-000000000009";
    act(() => {
      answers().deliver({ route: "compare", listingIds: [TOYOTA, removed, KIA], words: "compare", clarification: null, turnId: "removed", explorationId: 0 });
    });
    const reply = within(screen.getByTestId("removed"));
    expect(within(await reply.findByRole("table")).getAllByRole("columnheader")).toHaveLength(2);
    expect(reply.getByText("לא ניתן היה לקרוא רכב אחד, והוא לא נכלל.")).toBeInTheDocument();
  });

  it("asks nothing when 'it' follows a comparison of two cars", async () => {
    const answers = renderConversation();
    send(answers, "compare the red one and the Toyota");
    vi.mocked(getListing).mockClear();

    const ambiguous = send(answers, "does it have automatic headlights?");
    expect(ambiguous).toMatchObject({ route: "clarify", clarification: { reason: "several_match" } });
    expect(screen.queryByTestId(ambiguous.turnId)).toBeNull();
    expect(getListing).not.toHaveBeenCalled();
    expect(askQuestion).not.toHaveBeenCalled();
  });
});
