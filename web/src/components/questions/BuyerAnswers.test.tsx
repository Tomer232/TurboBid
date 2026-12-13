import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { QuestionOut, UserOut } from "@/lib/api/types";
import { CLAIMS_ANSWER, liveListing, question, SELLER } from "../../../test/fixtures.mjs";
import { TurnReply } from "@/components/conversation/TurnReply";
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

function renderCarPage(questions: QuestionOut[], user: UserOut | null, locale: "he" | "en" = "en") {
  return renderInApp(
    <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={questions} car={comparedCarOf(LISTING, "Mazda 3")}>
      <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
    </CarQuestions>,
    { user, locale },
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
    await act(async () => fireEvent.click(within(item).getByRole("button", { name: "Translate" })));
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

  it("on the seller's own listing, for a question that waits for a reply only", () => {
    const answered = { ...legacyQuestion("partly_answered"), id: "9e000000-0000-4000-8000-0000000000d3", status: "accepted_by_seller" as const };
    renderCarPage([legacyQuestion("partly_answered"), answered], SELLER_USER);
    expect(screen.getAllByTestId("seller-suggestion")).toHaveLength(1);
  });

  it("in Hebrew for a Hebrew seller, and nothing for an other-document suggestion", async () => {
    const other = { ...legacyQuestion("not_provided"), id: "9e000000-0000-4000-8000-0000000000d4", suggested_document_type: "other" as const };
    renderCarPage([legacyQuestion("not_provided"), other], { ...SELLER_USER, locale: "he" }, "he");
    const [suggestion] = screen.getAllByTestId("seller-suggestion");
    expect(screen.getAllByTestId("seller-suggestion")).toHaveLength(1);
    expect(suggestion).toHaveTextContent("מוצג רק לך. מסמך שיענה על השאלה:");
  });
});

describe("059D D4: Sent to the seller only once the listing-service forwarded the question", () => {
  const SENT = /Sent to the seller|sent to the seller|נשלח למוכר/;

  it("signed out, the visitor is asked to sign in and nothing says sent", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderCarPage([], null);
    await askAs("Was the gearbox replaced?");
    expect(screen.getByRole("link", { name: "Sign in to ask a question" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(SENT);
    expect(fetchMock).not.toHaveBeenCalled();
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
