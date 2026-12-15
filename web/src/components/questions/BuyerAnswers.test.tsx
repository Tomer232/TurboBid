import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { GoogleSignInState, QuestionOut, UserOut } from "@/lib/api/types";
import { CLAIMS_ANSWER, liveListing, question, SELLER } from "../../../test/fixtures.mjs";
import { TurnReply } from "@/components/conversation/TurnReply";
import { SessionContext } from "@/components/session/SessionProvider";
import { comparedCarOf, type QuestionTurn } from "@/lib/conversation";
import { jsonResponse, renderInApp } from "../../../test/render";
import { AwaitingReplies } from "./AwaitingReplies";
import { CarQuestions } from "./CarQuestions";
import { QuestionsSection } from "./QuestionsSection";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const LISTING = liveListing(NOW);
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const NOTE = "Whether the gearbox was replaced is not in the documents.";
// Words that only a document suggestion would put in front of a buyer, in both languages.
const COACHING = /would answer|שיענה|Inspection report|דוח בדיקה|Only you see this|מוצג רק לך/;

/** A question stored before 059D, still carrying the document that would answer it. */
function legacyQuestion(status: QuestionOut["status"], language: "he" | "en" = "en"): QuestionOut {
  return {
    ...question({
      id: `9e000000-0000-4000-8000-0000000000${status === "not_provided" ? "d1" : "d2"}`,
      text: language === "he" ? "הוחלפה תיבת ההילוכים?" : "Was the gearbox replaced?",
      language,
      createdAt: new Date(NOW).toISOString(),
      status,
      sentences: status === "not_provided" ? [] : [CLAIMS_ANSWER[1]],
    }),
    unanswered_note: status === "not_provided" ? null : NOTE,
    suggested_document_type: "inspection_report",
  };
}

function renderCarPage(
  questions: QuestionOut[],
  user: UserOut | null,
  locale: "he" | "en" = "en",
  googleSignIn?: GoogleSignInState,
) {
  return renderInApp(
    <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={questions} car={comparedCarOf(LISTING, "Mazda 3")}>
      <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
    </CarQuestions>,
    { user, locale, googleSignIn },
  );
}

function askAs(text: string) {
  fireEvent.change(screen.getByLabelText("Ask about this car"), { target: { value: text } });
  return act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));
}

function turnOf(asked: QuestionOut): QuestionTurn {
  return {
    kind: "question",
    id: "turn-1",
    text: asked.text,
    listingId: LISTING.id,
    title: "Mazda 3",
    status: "answered",
    question: asked,
    privateOutcome: null,
    problem: null,
  };
}

describe.each(["en", "he"] as const)("059D D3: a legacy document suggestion on the %s page", (locale) => {
  const statuses = ["not_provided", "partly_answered", "accepted_by_seller"] as const;

  it.each(statuses)("the expanded %s question shows no suggestion to a buyer or a visitor", (status) => {
    for (const user of [BUYER, null]) {
      const { unmount } = renderCarPage([legacyQuestion(status, locale)], user, locale);
      const [item] = document.querySelectorAll<HTMLElement>("li[data-question-status]");
      expect(item.textContent).not.toMatch(COACHING);
      expect(within(item).queryByTestId("seller-suggestion")).toBeNull();
      unmount();
    }
  });

  it.each(["not_provided", "partly_answered"] as const)("the reopened conversation turn for %s shows none", (status) => {
    renderInApp(<TurnReply turn={turnOf(legacyQuestion(status, locale))} onRestore={() => {}} />, { locale });
    expect(document.body.textContent).not.toMatch(COACHING);
  });
});

describe("059D D3: the compact card and the translated question", () => {
  it.each(["not_provided", "partly_answered"] as const)("the answer card for %s shows none", async (status) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, legacyQuestion(status)));
    renderCarPage([], BUYER);
    await askAs("Was the gearbox replaced?");
    const card = screen.getByTestId("answer-card");
    expect(card.textContent).not.toMatch(COACHING);
    expect(card).toHaveTextContent(status === "not_provided" ? "This listing doesn't say. Sent to the seller." : "The part not answered was sent to the seller.");
  });

  it("a translated Hebrew question keeps the plain line, with no suggestion", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { text: "Was the gearbox replaced?" }));
    renderCarPage([legacyQuestion("not_provided", "he")], BUYER);
    const [item] = document.querySelectorAll<HTMLElement>("li[data-question-status]");
    await act(async () => fireEvent.click(within(item).getByRole("button", { name: /^Translate / })));
    expect(within(item).getByText("Was the gearbox replaced?")).toBeInTheDocument();
    expect(item.querySelector("[lang=he][dir=rtl]")?.textContent).toBe("אין מידע במודעה. נשלח למוכר.");
    expect(item.textContent).not.toMatch(COACHING);
  });
});

describe("059D BA-4: the seller keeps the private suggestion", () => {
  it("on the awaiting-reply page, in the seller's language, with the reply box", async () => {
    const waiting = { ...legacyQuestion("not_provided", "he"), listing_title: { he: "מאזדה 3", en: "Mazda 3" } };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [waiting] }));
    renderInApp(<AwaitingReplies />, { user: SELLER_USER, locale: "en" });
    const suggestion = await screen.findByTestId("seller-suggestion");
    expect(suggestion).toHaveTextContent("Only you see this. A document that would answer it: Inspection report.");
    expect(screen.getByLabelText("Your reply")).toBeInTheDocument();
  });
});

/** The car page as the server renders it: public questions, so every suggestion is null. */
function publicQuestion(status: QuestionOut["status"], language: "he" | "en" = "en"): QuestionOut {
  return { ...legacyQuestion(status, language), suggested_document_type: null };
}

/** The seller's awaiting-reply route: the same questions, with the private suggestion. */
function awaitingItem(asked: QuestionOut, listingId = LISTING.id, suggested: QuestionOut["suggested_document_type"] = "inspection_report") {
  return { ...asked, listing_id: listingId, suggested_document_type: suggested, listing_title: { he: "מאזדה 3", en: "Mazda 3" } };
}

const AWAITING_URL = "/users/me/questions/awaiting-reply";
const OTHER_LISTING = "0b5e7a10-0000-4000-8000-0000000000aa";

function awaitingCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(AWAITING_URL));
}

/** Set by the page below once it mounts. */
const controls: { switchSession: (user: UserOut | null) => void; switchListing: (listingId: string) => void } = {
  switchSession: () => {},
  switchListing: () => {},
};

/** The real car page composition under a session and a listing that a test can change. */
function SwitchableCarPage({ questions, initialUser }: { questions: QuestionOut[]; initialUser: UserOut | null }) {
  const [user, setUser] = useState(initialUser);
  const [listingId, setListingId] = useState(LISTING.id);
  useEffect(() => {
    controls.switchSession = setUser;
    controls.switchListing = setListingId;
  }, []);
  return (
    <SessionContext.Provider value={{ user, setUser }}>
      <CarQuestions listingId={listingId} sellerId={SELLER.id} live initialQuestions={questions} car={comparedCarOf(LISTING, "Mazda 3")}>
        <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
      </CarQuestions>
    </SessionContext.Provider>
  );
}

function renderSwitchable(questions: QuestionOut[], user: UserOut | null, locale: "he" | "en" = "en") {
  return renderInApp(<SwitchableCarPage questions={questions} initialUser={user} />, { locale });
}

describe.each([
  ["en", "Only you see this. A document that would answer it: Inspection report."],
  ["he", "מוצג רק לך. מסמך שיענה על השאלה: דוח בדיקת רכב."],
] as const)("059D BA-4: the seller's listing page in %s reads the suggestion from the private route", (locale, line) => {
  it("shows it beside the reply box of the waiting question it belongs to, and nowhere else", async () => {
    const waiting = publicQuestion("not_provided", locale);
    const partly = { ...publicQuestion("partly_answered", locale), id: "9e000000-0000-4000-8000-0000000000e2" };
    const published = { ...publicQuestion("accepted_by_seller", locale), id: "9e000000-0000-4000-8000-0000000000e3" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, {
        items: [
          awaitingItem(waiting),
          // Scoped by listing as well as by question: an item filed under another car is not this one's.
          awaitingItem(partly, OTHER_LISTING),
          awaitingItem(published),
        ],
      }),
    );
    renderSwitchable([waiting, partly, published], { ...SELLER_USER, locale }, locale);
    const suggestion = await screen.findByTestId("seller-suggestion");
    expect(suggestion).toHaveTextContent(line);
    expect(screen.getAllByTestId("seller-suggestion")).toHaveLength(1);
    const item = suggestion.closest("li")!;
    expect(item).toHaveAttribute("id", `question-${waiting.id}`);
    expect(within(item).getByRole("textbox")).toBeInTheDocument();
    expect(awaitingCalls(fetchMock)).toHaveLength(1);
  });

  it("says nothing for an other-document suggestion", async () => {
    const waiting = publicQuestion("not_provided", locale);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [awaitingItem(waiting, LISTING.id, "other")] }));
    renderSwitchable([waiting], { ...SELLER_USER, locale }, locale);
    await act(async () => {});
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it.each([
    ["a buyer", BUYER],
    ["a visitor", null],
  ])("%s never asks the private route and sees no suggestion", async (_name, user) => {
    const waiting = publicQuestion("not_provided", locale);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [awaitingItem(waiting)] }));
    renderSwitchable([waiting], user, locale);
    await act(async () => {});
    expect(awaitingCalls(fetchMock)).toHaveLength(0);
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    expect(document.body.textContent).not.toMatch(COACHING);
  });
});

describe("059D BA-4: the private suggestion on the listing page fails safe", () => {
  const waiting = publicQuestion("not_provided");

  it.each([
    ["an expired session", jsonResponse(401, { status: 401, code: "not_authenticated", request_id: "r-3" })],
    ["a server error", jsonResponse(500, { status: 500, code: "internal_error", request_id: "r-4" })],
  ])("after %s the reply box stays, with no suggestion", async (_name, response) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    renderSwitchable([waiting], SELLER_USER);
    await act(async () => {});
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    expect(screen.getByLabelText("Your reply")).toBeInTheDocument();
  });

  it("while the read is slow the reply box is usable, and the suggestion follows", async () => {
    let answer: (response: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    renderSwitchable([waiting], SELLER_USER);
    expect(screen.getByLabelText("Your reply")).toBeInTheDocument();
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    await act(async () => answer(jsonResponse(200, { items: [awaitingItem(waiting)] })));
    expect(await screen.findByTestId("seller-suggestion")).toBeInTheDocument();
  });

  it("a sign-out while the read is in flight drops its late answer", async () => {
    let answer: (response: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    renderSwitchable([waiting], SELLER_USER);
    act(() => controls.switchSession(null));
    await act(async () => answer(jsonResponse(200, { items: [awaitingItem(waiting)] })));
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    expect(document.body.textContent).not.toMatch(COACHING);
  });

  it("an account switch to a buyer clears a shown suggestion", async () => {
    // A fresh response for each read: signing back in as the seller reads again.
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, { items: [awaitingItem(waiting)] }));
    renderSwitchable([waiting], SELLER_USER);
    await screen.findByTestId("seller-suggestion");
    act(() => controls.switchSession(BUYER));
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    act(() => controls.switchSession(SELLER_USER));
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    expect(await screen.findByTestId("seller-suggestion")).toBeInTheDocument();
  });

  it("another listing drops the first listing's suggestions, even when its own read answers late", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [awaitingItem(waiting)] }));
    renderSwitchable([waiting], SELLER_USER);
    await screen.findByTestId("seller-suggestion");
    let answer: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    act(() => controls.switchListing(OTHER_LISTING));
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
    await act(async () => answer(jsonResponse(200, { items: [awaitingItem(waiting)] })));
    expect(screen.queryByTestId("seller-suggestion")).toBeNull();
  });
});

describe("059D D4: Sent to the seller only once the listing-service forwarded the question", () => {
  const SENT = /Sent to the seller|sent to the seller|נשלח למוכר/;

  it("signed out, the visitor is asked to sign in and nothing says sent", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderCarPage([], null, "en", "enabled");
    await askAs("Was the gearbox replaced?");
    expect(screen.getByRole("link", { name: "Sign in to ask a question" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(SENT);
    // 056 Demo B: the only request is the inline Google button's sign-in challenge.
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/listing/sessions/google/challenges"]);
  });

  it("while the answer is pending, nothing says sent", async () => {
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>(() => {}));
    renderCarPage([], BUYER);
    await askAs("Was the gearbox replaced?");
    expect(document.body.textContent).not.toMatch(SENT);
  });

  it.each([
    ["failed", jsonResponse(201, { ...legacyQuestion("not_provided"), status: "failed" })],
    ["declined", jsonResponse(201, { ...legacyQuestion("not_provided"), status: "declined" })],
    ["unavailable", jsonResponse(503, { status: 503, code: "ai_unavailable", request_id: "r-1" })],
    ["rate limited", jsonResponse(429, { status: 429, code: "rate_limited", request_id: "r-2" })],
  ])("a %s answer is never shown as sent", async (_name, response) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    renderCarPage([], BUYER);
    await askAs("Was the gearbox replaced?");
    expect(document.body.textContent).not.toMatch(SENT);
    expect(document.querySelectorAll("li[data-question-status]")).toHaveLength(0);
  });

  it("a forwarded question says sent once in the card and joins the list once", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, legacyQuestion("not_provided")));
    renderCarPage([], BUYER);
    await askAs("Was the gearbox replaced?");
    expect(within(screen.getByTestId("answer-card")).getAllByText(/Sent to the seller/)).toHaveLength(1);
    expect(document.querySelectorAll("li[data-question-status=not_provided]")).toHaveLength(1);
  });
});
