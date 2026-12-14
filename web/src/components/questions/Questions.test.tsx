import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GoogleSignInState, ListingDocumentOut, ListingStatus, QuestionOut, UserOut } from "@/lib/api/types";
import {
  CLAIMS_ANSWER,
  FACTS,
  LISTING_IDS,
  liveListing,
  liveListingQuestions,
  question,
  QUESTION_IDS,
  SELLER,
} from "../../../test/fixtures.mjs";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { comparedCarOf } from "@/lib/conversation";
import { jsonResponse, renderInApp } from "../../../test/render";
import { AwaitingReplies } from "./AwaitingReplies";
import { CarQuestions } from "./CarQuestions";
import { QuestionsSection } from "./QuestionsSection";

// 061E: each Remove is named by its word and the question it removes, apart from the dialog's "Remove question".
const REMOVE = /^Remove (?!question$)/;

// These tests count and order the page's requests for replies and removals. The seller's read of
// their private suggestions has its own tests in BuyerAnswers.test.tsx (059D BA-4).
vi.mock("./useSellerSuggestions", () => ({ useSellerSuggestions: () => new Map() }));

const NOW = Date.parse("2026-12-05T10:00:00Z");
const LISTING = liveListing(NOW);
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "he" };

interface SectionOptions {
  questions?: QuestionOut[];
  user?: UserOut | null;
  locale?: "he" | "en";
  status?: ListingStatus;
  documents?: ListingDocumentOut[];
  /** The session check's Google header. */
  googleSignIn?: GoogleSignInState;
}

/** The Q&A list and the chat bar as the car page puts them together. */
function renderSection({
  questions = liveListingQuestions(NOW), user = null, locale = "en", status = "live", documents = LISTING.documents,
  googleSignIn,
}: SectionOptions = {}) {
  return renderInApp(
    <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live={status === "live"} initialQuestions={questions} car={comparedCarOf(LISTING, "Mazda 3")}>
      <QuestionsSection sellerId={SELLER.id} documents={documents} facts={LISTING.facts} />
    </CarQuestions>,
    { user, locale, googleSignIn },
  );
}

/** The questions as listed, outer items only (answers nest their own lists). */
function questionItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("li[data-question-status]")];
}

function itemOf(id: string): HTMLElement {
  const index = liveListingQuestions(NOW).findIndex((candidate) => candidate.id === id);
  return questionItems()[index];
}

/** A promise the test settles itself, to look at the page while a request is in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function typeQuestion(text: string) {
  fireEvent.change(screen.getByLabelText("Ask about this car"), { target: { value: text } });
}

function askedQuestion(status: QuestionOut["status"], overrides: Partial<QuestionOut> = {}): QuestionOut {
  return {
    ...question({
      id: "9e000000-0000-4000-8000-0000000000aa",
      text: "Were there claims?",
      language: "en",
      createdAt: new Date(NOW).toISOString(),
      status,
      sentences: status === "answered" ? CLAIMS_ANSWER : [],
    }),
    ...overrides,
  };
}

describe("the Q&A list (Q-5.a)", () => {
  it("AC-29: lists the questions newest first, as the API returns them, with the asker isolated, signed out", () => {
    renderSection({ user: null });
    const items = questionItems();
    expect(items.map((item) => item.dataset.questionStatus)).toEqual(["answered", "not_provided", "answered_by_seller"]);
    expect(items[0]).toHaveTextContent("Were there any insurance claims?");
    const asker = within(items[0]).getByText("Avi Buyer");
    expect(asker.tagName).toBe("BDI");
    expect(asker).toHaveAttribute("dir", "auto");
    expect(within(items[1]).getByText("האם יש שעבוד על הרכב?")).toHaveAttribute("dir", "auto");
  });

  it("AC-29: with no questions, one sentence says so", () => {
    renderSection({ questions: [] });
    expect(screen.getByText("No questions about this car yet.")).toBeInTheDocument();
    expect(questionItems()).toHaveLength(0);
  });

  it("AC-30: each sentence with its citations: document and fact sources as C-12.a names them", () => {
    renderSection();
    const citations = [...itemOf(QUESTION_IDS.answered).querySelectorAll<HTMLElement>("li[data-kind]")];
    const [factFromDocument, documentChunk, registryFact, modelStats, statement] = citations;

    expect(itemOf(QUESTION_IDS.answered)).toHaveTextContent("The insurance claims report lists one claim.");
    expect(documentChunk).toHaveTextContent("Insurance claims report, page 2");
    expect(within(documentChunk).getByText("נזק חלקי לפגוש אחורי")).toHaveAttribute("dir", "auto");
    expect(factFromDocument).toHaveTextContent("Insurance claims report, page 1");
    expect(registryFact).toHaveTextContent("Ministry of Transport registry, data as of 01/12/2026");
    expect(statement).toHaveTextContent("Seller's statement, not verified");
    expect(modelStats).toHaveTextContent("About this model, not this car");
    expect(citations.filter((citation) => citation.querySelector("[data-scope=model]"))).toEqual([modelStats]);
  });

  it("AC-30: a quote is rendered as text, never as HTML", () => {
    const markup = "<b>bold</b><img src=x onerror=alert(1)>";
    const withMarkup = askedQuestion("answered", {
      sentences: [{ text: "One claim.", citations: [{ ...CLAIMS_ANSWER[1].citations[0], quote: markup }] }],
    });
    renderSection({ questions: [withMarkup] });
    expect(screen.getByText(markup).tagName).toBe("BDI");
    expect(document.querySelector("b, img")).toBeNull();
  });

  it("AC-31 / 059D D3: not provided is worded in the question's language, without the document that would answer", () => {
    renderSection({ locale: "en" });
    const notProvided = itemOf(QUESTION_IDS.notProvided).querySelector<HTMLElement>("[lang]");
    expect(notProvided).toHaveAttribute("lang", "he");
    expect(notProvided).toHaveAttribute("dir", "rtl");
    expect(notProvided?.textContent).toBe("אין מידע במודעה. נשלח למוכר.");
  });

  it("AC-31: an English question on the Hebrew page is worded in English", () => {
    const english = askedQuestion("not_provided", { suggested_document_type: "inspection_report" });
    renderSection({ questions: [english], locale: "he" });
    const notProvided = questionItems()[0].querySelector<HTMLElement>("[lang]");
    expect(notProvided).toHaveAttribute("lang", "en");
    expect(notProvided?.textContent).toBe("This listing doesn't say. Sent to the seller.");
  });

  it("AC-31: without a suggested document, only that it was sent to the seller", () => {
    renderSection({ questions: [askedQuestion("not_provided")] });
    expect(questionItems()[0]).toHaveTextContent("Sent to the seller.");
    expect(questionItems()[0]).not.toHaveTextContent("would answer");
  });

  it("AC-31: a seller's reply is labelled as the seller's statement, not verified, on seller-tint", () => {
    renderSection();
    const reply = within(itemOf(QUESTION_IDS.answeredBySeller)).getByTestId("seller-reply");
    expect(reply).toHaveTextContent("Seller's statement, not verified");
    expect(reply).toHaveClass("bg-seller-tint");
    expect(within(reply).getByText("יש שני מפתחות.")).toHaveAttribute("dir", "auto");
  });
});

describe.each(["en", "he"] as const)("document suggestions on the %s listing page (spec 008 QA-9)", (locale) => {
  it.each([
    ["not_provided", "en", "This listing doesn't say. Sent to the seller."],
    ["not_provided", "he", "אין מידע במודעה. נשלח למוכר."],
    ["partly_answered", "en", "The part not answered was sent to the seller."],
    ["partly_answered", "he", "החלק שלא נענה נשלח למוכר."],
    ["accepted_by_seller", "en", "The seller did not add an answer to this part."],
    ["accepted_by_seller", "he", "המוכר לא הוסיף תשובה לחלק הזה."],
  ] as const)("omits an other-document suggestion for %s in %s", (status, language, expected) => {
    const question = askedQuestion(status, {
      language,
      sentences: status === "not_provided" ? [] : [CLAIMS_ANSWER[1]],
      suggested_document_type: "other",
    });
    renderSection({ questions: [question], locale });

    const line = questionItems()[0].querySelector(`[lang=${language}]`);
    expect(line?.textContent).toBe(expected);
  });
});

describe("a long Q&A list and its sources (spec 046 RV-9)", () => {
  /** `count` answered questions, newest first, numbered from 1. */
  function manyQuestions(count: number): QuestionOut[] {
    return Array.from({ length: count }, (_, index) =>
      askedQuestion("answered", {
        id: `9e000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        text: `Question ${index + 1}?`,
        created_at: new Date(NOW - index * 60_000).toISOString(),
      }),
    );
  }

  it("AC-8: with 25 questions, 3 show; see more adds 3, 5, then the rest, and the header follows", () => {
    renderSection({ questions: manyQuestions(25) });
    const count = screen.getByTestId("questions-count");
    expect(questionItems()).toHaveLength(3);
    expect(questionItems()[0]).toHaveTextContent("Question 1?");
    expect(count).toHaveTextContent("3 of 25 questions");

    for (const [label, shown] of [["Show 3 more questions", 6], ["Show 5 more questions", 11], ["Show 14 more questions", 25]] as const) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(questionItems()).toHaveLength(shown);
      expect(count).toHaveTextContent(`${shown} of 25 questions`);
    }
    expect(screen.queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
  });

  it("AC-8: in Hebrew, the count and the button are worded in Hebrew", () => {
    renderSection({ questions: manyQuestions(4), locale: "he" });
    expect(screen.getByTestId("questions-count")).toHaveTextContent("3 מתוך 4 שאלות");
    fireEvent.click(screen.getByRole("button", { name: "עוד שאלה אחת" }));
    expect(questionItems()).toHaveLength(4);
  });

  it("AC-8: three questions or fewer show with no see more button", () => {
    renderSection();
    expect(questionItems()).toHaveLength(3);
    expect(screen.getByTestId("questions-count")).toHaveTextContent("3 of 3 questions");
    expect(screen.queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
  });

  it("AC-9: three citations show the first and a 2 more sources toggle that reveals the other two", () => {
    const [first, second] = CLAIMS_ANSWER;
    const threeSources = askedQuestion("answered", {
      sentences: [first, { ...second, citations: [...second.citations, { ...second.citations[0], source_id: "chunk:other", quote: "Second quote" }] }],
    });
    renderSection({ questions: [threeSources] });
    const citations = [...questionItems()[0].querySelectorAll<HTMLElement>("li[data-kind]")];
    expect(citations.map((citation) => citation.hidden)).toEqual([false, true, true]);

    const toggle = screen.getByRole("button", { name: "2 more sources" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(citations.map((citation) => citation.hidden)).toEqual([false, false, false]);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAccessibleName("Fewer sources");
    fireEvent.click(toggle);
    expect(citations.map((citation) => citation.hidden)).toEqual([false, true, true]);
  });

  it("AC-9: in Hebrew the toggle reads עוד 2 מקורות, then פחות מקורות", () => {
    const [first, second] = CLAIMS_ANSWER;
    const threeSources = askedQuestion("answered", {
      sentences: [first, { ...second, citations: [...second.citations, { ...second.citations[0], source_id: "chunk:other", quote: "Second quote" }] }],
    });
    renderSection({ questions: [threeSources], locale: "he" });
    fireEvent.click(screen.getByRole("button", { name: "עוד 2 מקורות" }));
    expect(screen.getByRole("button", { name: "פחות מקורות" })).toBeInTheDocument();
  });

  it("RV-9.a: one citation has no toggle; a quote two sentences share is listed once", () => {
    const [first] = CLAIMS_ANSWER;
    renderSection({ questions: [askedQuestion("answered", { sentences: [first, { ...first, text: "Again." }] })] });
    expect(questionItems()[0].querySelectorAll("li[data-kind]")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /more sources/ })).toBeNull();
  });
});

/** Use the real conversation state for a buyer who inspected Toyota before opening Mazda. */
function ViewedListings() {
  const { viewCar } = useConversation();
  const current = comparedCarOf(LISTING, "Mazda 3");
  function visit() {
    viewCar({ ...current, listingId: "earlier", title: "Toyota Corolla", names: ["Toyota", "Corolla", "טויוטה", "קורולה"] });
    viewCar(current);
  }
  return (
    <>
      <button onClick={visit}>Visit both</button>
      <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={[]} car={current}>
        <div />
      </CarQuestions>
    </>
  );
}

function afterTwoVisits(locale: "he" | "en") {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  renderInApp(<ConversationProvider><ViewedListings /></ConversationProvider>, { user: BUYER, locale });
  fireEvent.click(screen.getByRole("button", { name: "Visit both" }));
  const input = screen.getByRole("textbox");
  return (text: string) => {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.submit(input.closest("form")!);
    return input;
  };
}

describe("Q-7, 049 §7: references to other cars stay private", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it.each([
    ["en", "Does this cost more than the Toyota I just viewed?"],
    ["he", "האם זה יותר יקר מהקודם?"],
    ["en", "Would I pay less for the Corolla?"],
    ["he", "ומה לגבי הטויוטה?"],
    ["en", "Is it faster than that Honda?"],
    ["en", "Honda vs Ford?"],
    ["he", "האם הוא חסכוני יותר מהמיצובישי?"],
  ] as const)("holds the draft without posting or guessing the pair in %s: %s", (locale, text) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const submit = afterTwoVisits(locale);
    expect(submit(text)).toHaveValue(text);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Is the mileage accurate vs the odometer?"],
    ["he", "האם יש לרכב הזה היסטוריית טיפולים?"],
    ["he", "האם הקילומטראז׳ נכון לעומת מד המרחק?"],
    ["en", "Does this Mazda have more than 100,000 km?"],
    ["en", "How many previous owners did this car have?"],
  ] as const)("posts only the current-car question in %s: %s", (locale, text) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(deferred<Response>().promise);
    afterTwoVisits(locale)(text);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/listing/listings/${LISTING.id}/questions`);
    expect(JSON.parse(String(init?.body))).toEqual({ text, accept_auction: true });
  });
});

describe("the chat bar on the car page (CB-1, CP-13, CP-14, Q-1.a)", () => {
  it("AC-5: one input with the car's placeholder and one Ask button, after the list", () => {
    renderSection({ user: BUYER });
    const inputs = screen.getAllByLabelText("Ask about this car");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveAttribute("placeholder", "Ask about this car");
    expect(screen.getAllByRole("button", { name: "Ask" })).toHaveLength(1);
    const list = document.querySelector("ul");
    expect(list!.compareDocumentPosition(inputs[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-5: in Hebrew, the placeholder and the button are worded in Hebrew", () => {
    renderSection({ user: BUYER, locale: "he" });
    expect(screen.getByLabelText("שאלה על הרכב")).toHaveAttribute("placeholder", "שאלה על הרכב");
    expect(screen.getByRole("button", { name: "שליחה" })).toBeInTheDocument();
  });

  it("AC-4: the seller gets no bar", () => {
    renderSection({ user: SELLER_USER });
    expect(screen.queryByLabelText("Ask about this car")).toBeNull();
  });

  it("AC-4: a closed listing shows no bar", () => {
    renderSection({ user: BUYER, status: "closed" });
    expect(screen.queryByLabelText("Ask about this car")).toBeNull();
  });

  it("AC-26: signed out, sending asks to sign in and comes back here, keeping the text, with no request", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: null, googleSignIn: "enabled" });
    typeQuestion("Were there claims?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(screen.getByRole("link", { name: "Sign in to ask a question" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING_IDS.live}`)}`,
    );
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("Were there claims?");
    // 056 Demo B: the only request is the inline Google button's sign-in challenge.
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/listing/sessions/google/challenges"]);
  });

  it.each([
    ["en", "Which of the two cars is cheaper?", false],
    ["he", "מה ההבדל בין שתי המכוניות?", false],
    ["en", "Which one is better?", true],
    ["he", "איזה מהם עדיף?", true],
  ] as const)("Q-7, 049 §7: never posts a private or ambiguous comparison in %s: %s", (locale, text, ambiguous) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: BUYER, locale });
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: text } });
    fireEvent.submit(input.closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(input).toHaveValue(ambiguous ? text : "");
    if (ambiguous) expect(screen.getByRole("alert")).toBeVisible();
  });

  it("Q-7: comparing mileage to the odometer is a question about this listing", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(deferred<Response>().promise);
    renderSection({ user: BUYER });
    const text = "Is the mileage accurate vs the odometer?";
    typeQuestion(text);
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ text, accept_auction: true });
  });

  it("AC-26: client checks mirror 3 to 500 characters, before any request", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: BUYER });
    typeQuestion("  ab  ");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This is too short.");
    typeQuestion("a".repeat(501));
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This is too long.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-26: sending shows progress; the answer shows in the card and at the top of the list, and the bar empties", async () => {
    const answer = deferred<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(answer.promise);
    renderSection({ user: BUYER });
    typeQuestion("  Were there claims?  ");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Looking for the answer in this listing's sources");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/listings/${LISTING_IDS.live}/questions`);
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Were there claims?", accept_auction: true });

    await act(async () => answer.resolve(jsonResponse(201, askedQuestion("answered"))));
    // RV-9: the 3 newest show, the new one first.
    expect(questionItems()).toHaveLength(3);
    expect(screen.getByTestId("questions-count")).toHaveTextContent("3 of 4 questions");
    expect(questionItems()[0]).toHaveTextContent("Were there claims?");
    expect(questionItems()[0]).toHaveTextContent("Insurance claims report, page 2");
    const toSources = screen.getByRole("link", { name: "See the answer's sources" });
    expect(toSources).toHaveAttribute("href", `#${questionItems()[0].id}`);
    expect(toSources.closest("[data-testid=answer-card]")).toHaveTextContent("The insurance claims report lists one claim.");
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("CB-6: text typed while the answer is pending stays in the bar when the answer arrives", async () => {
    const answer = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockReturnValue(answer.promise);
    renderSection({ user: BUYER });
    typeQuestion("Were there claims?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    typeQuestion("Is there a lien on the car?");

    await act(async () => answer.resolve(jsonResponse(201, askedQuestion("answered"))));
    expect(questionItems()[0]).toHaveTextContent("Were there claims?");
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("Is there a lien on the car?");
  });

  it.each([
    ["declined", "This question is not about the car, so it was not answered."],
    ["failed", "The answer could not be prepared. Try again in a moment."],
  ] as const)("AC-26: a %s result is shown in the card only", async (status, sentence) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, askedQuestion(status)));
    renderSection({ user: BUYER });
    typeQuestion("Were there claims?");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));

    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(questionItems()).toHaveLength(3);
    expect(questionItems().some((item) => item.textContent?.includes(sentence))).toBe(false);
  });

  it("AC-26: a 429 says how long to wait, from Retry-After, and keeps the text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: 429, code: "rate_limited", request_id: "r-1" }), {
        status: 429,
        headers: { "Content-Type": "application/problem+json", "Retry-After": "1500" },
      }),
    );
    renderSection({ user: BUYER });
    typeQuestion("Were there claims?");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You have asked many questions on this listing. Try again in 25 minutes.",
    );
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("Were there claims?");
  });

  it.each(["en", "he"] as const)("CB-7: a listing error cannot dismiss a later answer in %s", async (locale) => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(jsonResponse(503, { status: 503, code: "ai_unavailable", request_id: "r-2" }))
        .mockResolvedValueOnce(jsonResponse(201, askedQuestion("answered")));
      renderSection({ user: BUYER, locale });
      const input = screen.getByRole("textbox");
      fireEvent.change(input, { target: { value: "Were there claims?" } });
      await act(async () => fireEvent.submit(input.closest("form")!));
      const card = screen.getByRole("alert").closest('[data-slot="card"]')!;
      expect(card.querySelector('[data-slot="alert"]')).toBeNull();
      expect(card.querySelector("svg.lucide-circle-alert")).toBeVisible();
      act(() => vi.advanceTimersByTime(4000));
      await act(async () => fireEvent.submit(input.closest("form")!));
      act(() => vi.advanceTimersByTime(6000));
      expect(screen.getByTestId("answer-card")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("AC-26: a 503 shows its sentence and keeps the text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(503, { status: 503, code: "ai_unavailable", request_id: "r-2" }),
    );
    renderSection({ user: BUYER, locale: "he" });
    fireEvent.change(screen.getByLabelText("שאלה על הרכב"), { target: { value: "האם היו תביעות?" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "שליחה" })));

    expect(screen.getByRole("alert")).toHaveTextContent("העוזר לא זמין כרגע. אפשר לנסות שוב בעוד רגע.");
    expect(screen.getByLabelText("שאלה על הרכב")).toHaveValue("האם היו תביעות?");
  });
});

describe("the seller's reply on the listing page (Q-4.b)", () => {
  it("AC-34: the seller sees a reply box on the not provided question and on no other", () => {
    renderSection({ user: SELLER_USER });
    const boxes = screen.getAllByLabelText("Your reply");
    expect(boxes).toHaveLength(1);
    expect(itemOf(QUESTION_IDS.notProvided)).toContainElement(boxes[0]);
  });

  it("AC-34: a reply replaces the box with the published reply, without a reload", async () => {
    const published = {
      ...liveListingQuestions(NOW)[1],
      status: "answered_by_seller",
      seller_reply: "אין שעבוד.",
      seller_replied_at: new Date(NOW).toISOString(),
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, published));
    renderSection({ user: SELLER_USER });
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "אין שעבוד." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish reply" })));

    expect(String(fetchMock.mock.calls[0][0])).toBe(`/api/listing/questions/${QUESTION_IDS.notProvided}/reply`);
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    const reply = within(itemOf(QUESTION_IDS.notProvided)).getByTestId("seller-reply");
    expect(reply).toHaveTextContent("Seller's statement, not verified");
    expect(reply).toHaveTextContent("אין שעבוד.");
  });

  it("AC-34: 409 question_not_awaiting_reply shows its sentence", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(409, { status: 409, code: "question_not_awaiting_reply", request_id: "r-3" }),
    );
    renderSection({ user: SELLER_USER });
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "אין שעבוד." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish reply" })));
    expect(screen.getByRole("alert")).toHaveTextContent("This question already has a reply.");
  });

  it("AC-34: a buyer sees no reply box", () => {
    renderSection({ user: BUYER });
    expect(screen.queryByLabelText("Your reply")).toBeNull();
  });
});

describe("a question the sources answer in part (spec 031)", () => {
  const NOTE = "The licence's validity date is not in the documents.";
  const partly = askedQuestion("partly_answered", {
    sentences: [CLAIMS_ANSWER[1]],
    unanswered_note: NOTE,
    suggested_document_type: "inspection_report",
  });

  it("PA-6: the cited sentence with its source, the assistant's note, then the rest went to the seller", () => {
    renderSection({ questions: [partly] });
    const [item] = questionItems();
    expect(item).toHaveAttribute("data-question-status", "partly_answered");
    expect(item).toHaveTextContent("It was partial damage to the rear bumper.");
    expect(item.querySelector("li[data-kind=document]")).toHaveTextContent("Insurance claims report, page 2");
    const note = within(item).getByTestId("unanswered-note");
    expect(note).toHaveTextContent("Assistant's note");
    expect(within(note).getByText(NOTE)).toHaveAttribute("lang", "en");
    expect(item).toHaveTextContent("The part not answered was sent to the seller.");
    expect(item).not.toHaveTextContent("would answer");
    expect(item).not.toHaveTextContent("doesn't say");
    const text = item.textContent ?? "";
    expect(text.indexOf("rear bumper")).toBeLessThan(text.indexOf(NOTE));
    expect(text.indexOf(NOTE)).toBeLessThan(text.indexOf("The part not answered"));
  });

  it("PA-6: a Hebrew question on the English page says the rest went to the seller in Hebrew", () => {
    renderSection({ questions: [{ ...partly, language: "he", unanswered_note: "תוקף הרישיון לא מופיע במסמכים." }] });
    const [item] = questionItems();
    expect(item.querySelector("[dir=rtl]")).toHaveTextContent("החלק שלא נענה נשלח למוכר.");
    expect(within(item).getByTestId("unanswered-note")).toHaveTextContent("Assistant's note");
  });

  it("PA-2: without a note, only the sentences and the line for the seller", () => {
    renderSection({ questions: [{ ...partly, unanswered_note: null }] });
    expect(screen.queryByTestId("unanswered-note")).toBeNull();
    expect(questionItems()[0]).toHaveTextContent("The part not answered was sent to the seller.");
  });

  it("PA-4: the seller gets a reply box on it", () => {
    renderSection({ questions: [partly], user: SELLER_USER });
    expect(within(questionItems()[0]).getByLabelText("Your reply")).toBeInTheDocument();
  });

  it("PA-4: after the reply, the cited sentence and the seller's statement, and no note", () => {
    const replied = { ...partly, status: "answered_by_seller" as const, seller_reply: "Valid until March 2027." };
    renderSection({ questions: [replied] });
    const [item] = questionItems();
    expect(item).toHaveTextContent("It was partial damage to the rear bumper.");
    expect(within(item).getByTestId("seller-reply")).toHaveTextContent("Seller's statement, not verified");
    expect(within(item).getByTestId("seller-reply")).toHaveTextContent("Valid until March 2027.");
    expect(screen.queryByTestId("unanswered-note")).toBeNull();
    expect(item).not.toHaveTextContent("sent to the seller");
  });

  it("PA-6: the answer card shows the cited part and that the rest went to the seller", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, partly));
    renderSection({ user: BUYER });
    typeQuestion("Any damage, and until when is the licence valid?");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));

    const card = screen.getByTestId("answer-card");
    expect(card).toHaveTextContent("It was partial damage to the rear bumper.");
    expect(card).toHaveTextContent("The part not answered was sent to the seller.");
  });
});

describe("removing a question and editing a reply (spec 033)", () => {
  const ANSWERED_ITEM = () => itemOf(QUESTION_IDS.answered);
  const REPLIED_ITEM = () => itemOf(QUESTION_IDS.answeredBySeller);

  function removeButtons(): HTMLElement[] {
    return screen.queryAllByRole("button", { name: REMOVE });
  }

  it("AC-9 / QM-10: signed out, and as another user, no control shows", () => {
    renderSection({ user: null });
    expect(removeButtons()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Edit reply" })).toBeNull();
  });

  it("AC-9 / QM-10: the asker sees Remove on their own questions only, and no Edit reply", () => {
    renderSection({ user: BUYER });
    expect(within(ANSWERED_ITEM()).getByRole("button", { name: REMOVE })).toBeInTheDocument();
    expect(within(REPLIED_ITEM()).queryByRole("button", { name: REMOVE })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit reply" })).toBeNull();
  });

  it("AC-9 / QM-10: the seller sees Remove on every question and Edit reply on their reply only", () => {
    renderSection({ user: SELLER_USER });
    expect(removeButtons()).toHaveLength(3);
    const edits = screen.getAllByRole("button", { name: "Edit reply" });
    expect(edits).toHaveLength(1);
    expect(REPLIED_ITEM()).toContainElement(edits[0]);
  });

  it("QM-5, QM-9: on a closed listing nobody gets a control", () => {
    renderSection({ user: SELLER_USER, status: "closed" });
    expect(removeButtons()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Edit reply" })).toBeNull();
  });

  it("AC-9 / QM-11: Remove asks first, saying it cannot be undone; cancel keeps the question with no request", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: SELLER_USER });
    fireEvent.click(within(ANSWERED_ITEM()).getByRole("button", { name: REMOVE }));
    const dialog = screen.getByRole("dialog", { name: "Remove this question?" });
    expect(dialog).toHaveTextContent("This cannot be undone.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(questionItems()).toHaveLength(3);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-9 / QM-11: confirmed, the card leaves the list without a reload and the count drops by one", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    renderSection({ user: SELLER_USER, locale: "he" });
    fireEvent.click(within(ANSWERED_ITEM()).getByRole("button", { name: /^הסרה / }));
    const dialog = screen.getByRole("dialog", { name: "להסיר את השאלה?" });
    expect(dialog).toHaveTextContent("אי אפשר לבטל את הפעולה.");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "הסרת השאלה" })));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/questions/${QUESTION_IDS.answered}`);
    expect(init?.method).toBe("DELETE");
    expect(questionItems()).toHaveLength(2);
    expect(screen.queryByText("Were there any insurance claims?")).toBeNull();
  });

  it("QM-14: a refused removal shows the problem in the dialog and keeps the question", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(409, { status: 409, code: "listing_closed", request_id: "r-4" }),
    );
    renderSection({ user: BUYER });
    fireEvent.click(within(ANSWERED_ITEM()).getByRole("button", { name: REMOVE }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove question" })));

    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(
      "This auction has ended, so its questions and answers can no longer change.",
    );
    expect(questionItems()).toHaveLength(3);
  });

  it("AC-10 / QM-12: Edit reply opens the reply prefilled; cancel changes nothing", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: SELLER_USER });
    fireEvent.click(screen.getByRole("button", { name: "Edit reply" }));
    expect(within(REPLIED_ITEM()).getByLabelText("Your reply")).toHaveValue("יש שני מפתחות.");
    expect(within(REPLIED_ITEM()).queryByTestId("seller-reply")).toBeNull();
    fireEvent.click(within(REPLIED_ITEM()).getByRole("button", { name: "Cancel" }));

    expect(within(REPLIED_ITEM()).getByTestId("seller-reply")).toHaveTextContent("יש שני מפתחות.");
    expect(within(REPLIED_ITEM()).queryByLabelText("Your reply")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-10 / QM-7, QM-12: saved, the new text and the edited mark show without a reload", async () => {
    const editedAt = "2026-12-05T09:30:00Z";
    const edited = { ...liveListingQuestions(NOW)[2], seller_reply: "שלושה מפתחות.", seller_reply_edited_at: editedAt };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, edited));
    renderSection({ user: SELLER_USER });
    fireEvent.click(screen.getByRole("button", { name: "Edit reply" }));
    fireEvent.change(within(REPLIED_ITEM()).getByLabelText("Your reply"), { target: { value: "  שלושה מפתחות.  " } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save reply" })));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/questions/${QUESTION_IDS.answeredBySeller}/reply`);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "שלושה מפתחות." });
    const reply = within(REPLIED_ITEM()).getByTestId("seller-reply");
    expect(reply).toHaveTextContent("שלושה מפתחות.");
    expect(within(reply).getByTestId("reply-edited")).toHaveTextContent(/^Edited \S+/);
    expect(screen.getByRole("button", { name: "Edit reply" })).toBeInTheDocument();
  });

  it("QM-14: in Hebrew, the edited mark and the controls are worded in Hebrew", () => {
    const edited = { ...liveListingQuestions(NOW)[2], seller_reply_edited_at: new Date(NOW).toISOString() };
    renderSection({ user: SELLER_USER, locale: "he", questions: [edited] });
    expect(screen.getByTestId("reply-edited")).toHaveTextContent(/^נערכה /);
    expect(screen.getByRole("button", { name: "עריכת התשובה" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^הסרה / })).toBeInTheDocument();
  });
});

describe("readable fact citations (spec 033 CL-1 to CL-3)", () => {
  function citing(factId: string, quote: string): QuestionOut {
    return askedQuestion("answered", {
      sentences: [{ text: "From the registry.", citations: [{ source_id: `fact:${factId}`, kind: "fact", scope: "listing", quote }] }],
    });
  }

  function citationOf(factId: string, quote: string, locale: "he" | "en", documents?: ListingDocumentOut[]): HTMLElement {
    renderSection({ questions: [citing(factId, quote)], locale, documents });
    return document.querySelector<HTMLElement>("li[data-kind=fact]")!;
  }

  it.each([
    ["en", FACTS.registryReverseCamera, "safety.reverse_camera: true", "Reverse camera: Yes", "Ministry of Transport registry"],
    ["he", FACTS.registryReverseCamera, "safety.reverse_camera: true", "מצלמת רוורס: כן", "מאגר משרד התחבורה"],
    ["en", FACTS.registryFuel, "fuel: petrol", "Fuel: Petrol", "Ministry of Transport registry"],
    ["he", FACTS.registryFuel, "fuel: petrol", "דלק: בנזין", "מאגר משרד התחבורה"],
    ["en", FACTS.registryListPrice, "list_price_nis: 302600", "List price when new (₪): 302,600", "Ministry of Transport registry"],
    ["he", FACTS.registryListPrice, "list_price_nis: 302600", "מחיר מחירון כחדש (₪): 302,600", "מאגר משרד התחבורה"],
    ["en", FACTS.registryOwnerCount, "owner_count: 1", "Owners: 1", "Ministry of Transport registry"],
    ["he", FACTS.registryOwnerCount, "owner_count: 1", "מספר בעלים: 1", "מאגר משרד התחבורה"],
    ["en", FACTS.registryTestValidUntil, "test_valid_until: 2027-07-27", "Test valid until: 27/07/2027", "Ministry of Transport registry"],
    ["he", FACTS.registryTestValidUntil, "test_valid_until: 2027-07-27", "תוקף טסט עד: 27.7.2027", "מאגר משרד התחבורה"],
    ["en", FACTS.sellerMileage, "mileage: 86400", "Mileage (km): 86,400", "Stated by the seller"],
    ["he", FACTS.sellerMileage, "mileage: 86400", "קילומטראז׳ (ק״מ): 86,400", "לפי המוכר"],
    ["en", FACTS.registryOriginalUse, "original_use: leasing", "Original use: Leasing", "Ministry of Transport registry"],
    ["he", FACTS.registryOriginalUse, "original_use: leasing", "שימוש מקורי: ליסינג", "מאגר משרד התחבורה"],
    ["en", FACTS.registryOwnerType, "owner_type: private", "Owner type: Private", "Ministry of Transport registry"],
    ["he", FACTS.registryOwnerType, "owner_type: private", "סוג בעלות: פרטית", "מאגר משרד התחבורה"],
  ] as const)("AC-12: in %s, %s reads as its label and value and keeps its registry line", (locale, factId, quote, readable, registry) => {
    const citation = citationOf(factId, quote, locale);
    expect(within(citation).getByTestId("cited-fact")).toHaveTextContent(readable);
    expect(citation).not.toHaveTextContent(quote);
    expect(citation).toHaveTextContent(registry);
  });

  it.each([
    ["en", "garage_invoice", "service_visit.1.date", "2025-07-31", "Date: 31/07/2025"],
    ["he", "garage_invoice", "service_visit.1.date", "2025-07-31", "תאריך: 31.7.2025"],
    ["en", "vehicle_licence", "validity_date", "2026-12-07", "Valid until: 07/12/2026"],
    ["he", "vehicle_licence", "validity_date", "2026-12-07", "בתוקף עד: 7.12.2026"],
    ["en", "garage_invoice", "service_visit.1.odometer", 10043, "Odometer: 10,043 km"],
    ["he", "garage_invoice", "service_visit.1.odometer", 10043, "קילומטראז׳: 10,043 ק״מ"],
  ] as const)("CL-2: in %s, a %s formats %s as on the listing", (locale, documentType, name, value, readable) => {
    const factId = "f0000000-0000-4000-8000-000000000012";
    const quote = `${name}: ${value}`;
    const citation = citationOf(factId, quote, locale, [{
      id: "d0000000-0000-4000-8000-000000000004",
      document_type: documentType,
      issue_date: "2025-07-31",
      issue_date_found: true,
      facts: [{ id: factId, name, value, quote, page: 1 }],
    }]);
    expect(within(citation).getByTestId("cited-fact")).toHaveTextContent(readable);
  });

  it("CL-2: a formatted number reads left to right on the Hebrew page", () => {
    const citation = citationOf(FACTS.registryListPrice, "list_price_nis: 302600", "he");
    expect(within(citation).getByText("302,600")).toHaveAttribute("dir", "ltr");
  });

  it("AC-13 / CL-3: a fact without a label shows its stored quote exactly as before", () => {
    const citation = citationOf(FACTS.unlabelledFact, "unlabelled_detail: 7", "en");
    expect(within(citation).getByText("unlabelled_detail: 7").tagName).toBe("BDI");
    expect(citation.querySelector("q")).toHaveTextContent("unlabelled_detail: 7");
    expect(within(citation).queryByTestId("cited-fact")).toBeNull();
  });

  it("AC-13 / CL-3: a fact the listing no longer lists shows its stored quote", () => {
    const citation = citationOf("f0000000-0000-4000-8000-0000000000ff", "fuel: diesel", "en");
    expect(citation.querySelector("q")).toHaveTextContent("fuel: diesel");
  });

  it("AC-13 / CL-3: a document citation renders exactly as before", () => {
    renderSection();
    const documentChunk = itemOf(QUESTION_IDS.answered).querySelector<HTMLElement>("li[data-kind=document]")!;
    expect(documentChunk.querySelector("q")).toHaveTextContent("נזק חלקי לפגוש אחורי");
    expect(within(documentChunk).queryByTestId("cited-fact")).toBeNull();
  });
});

describe("questions waiting on my listings (Q-4.b)", () => {
  const waiting = [
    {
      ...askedQuestion("not_provided", { id: "9e000000-0000-4000-8000-0000000000b1", text: "Oldest question" }),
      listing_title: { he: "מאזדה 3 שמורה", en: "Mazda 3, test until May" },
    },
    {
      ...askedQuestion("not_provided", { id: "9e000000-0000-4000-8000-0000000000b2", text: "Newer question", listing_id: LISTING_IDS.endingSoon }),
      listing_title: { he: "טויוטה קורולה היברידית", en: "Toyota Corolla hybrid" },
    },
  ];

  it("WS-7 (spec 021): each listing's title is in the page's language", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: waiting }));
    renderInApp(<AwaitingReplies />, { user: SELLER_USER, locale: "he" });
    expect(await screen.findByRole("link", { name: "מאזדה 3 שמורה" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "טויוטה קורולה היברידית" })).toBeInTheDocument();
  });

  it("AC-35: oldest first, each under its listing's title linking to the listing, with a reply box", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: waiting }));
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });

    expect(await screen.findByText("Oldest question")).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/listing/users/me/questions/awaiting-reply");
    const items = questionItems();
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Oldest question"),
      expect.stringContaining("Newer question"),
    ]);
    expect(within(items[0]).getByRole("link", { name: "Mazda 3, test until May" })).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
    expect(within(items[1]).getByRole("link", { name: "Toyota Corolla hybrid" })).toHaveAttribute(
      "href",
      `/en/listings/${LISTING_IDS.endingSoon}`,
    );
    expect(screen.getAllByLabelText("Your reply")).toHaveLength(2);
  });

  it("AC-35: a reply shows in place of its box", async () => {
    const published = { ...waiting[0], status: "answered_by_seller", seller_reply: "Two keys." };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/reply") ? jsonResponse(200, published) : jsonResponse(200, { items: waiting }),
    );
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    await screen.findByText("Oldest question");
    const [firstBox] = screen.getAllByLabelText("Your reply");
    fireEvent.change(firstBox, { target: { value: "Two keys." } });
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Publish reply" })[0]));

    expect(within(questionItems()[0]).getByTestId("seller-reply")).toHaveTextContent("Two keys.");
    expect(screen.getAllByLabelText("Your reply")).toHaveLength(1);
  });

  it("AC-11 / QM-13: the seller removes a question through the confirmation and it leaves the list", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) =>
        init?.method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse(200, { items: waiting }),
      );
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    await screen.findByText("Oldest question");
    fireEvent.click(within(questionItems()[0]).getByRole("button", { name: REMOVE }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove question" })));

    expect(String(fetchMock.mock.calls[1][0])).toBe(`/api/listing/questions/${waiting[0].id}`);
    expect(questionItems().map((item) => item.textContent)).toEqual([expect.stringContaining("Newer question")]);
  });

  it("AC-11: removing the last waiting question says nothing is waiting", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse(200, { items: [waiting[0]] }),
    );
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    await screen.findByText("Oldest question");
    fireEvent.click(screen.getByRole("button", { name: REMOVE }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove question" })));
    expect(screen.getByText("No questions are waiting for your reply.")).toBeInTheDocument();
  });

  it("says so when nothing is waiting", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [] }));
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    expect(await screen.findByText("No questions are waiting for your reply.")).toBeInTheDocument();
  });
});

describe("publishing a partial answer as it is (spec 034)", () => {
  const NOTE = "The licence's validity date is not in the documents.";
  const partly = askedQuestion("partly_answered", {
    sentences: [CLAIMS_ANSWER[1]],
    unanswered_note: NOTE,
    suggested_document_type: "inspection_report",
  });
  const accepted = { ...partly, status: "accepted_by_seller" as const };
  const notProvided = askedQuestion("not_provided", { id: "9e000000-0000-4000-8000-0000000000ab" });

  it("AC-8 / PP-8: the seller sees Publish as is beside Publish reply on a partly answered question only", () => {
    renderSection({ questions: [partly, notProvided], user: SELLER_USER });
    const [partlyItem, notProvidedItem] = questionItems();
    expect(within(partlyItem).getByRole("button", { name: "Publish reply" })).toBeInTheDocument();
    expect(within(partlyItem).getByRole("button", { name: "Publish as is" })).toBeInTheDocument();
    expect(within(notProvidedItem).getByRole("button", { name: "Publish reply" })).toBeInTheDocument();
    expect(within(notProvidedItem).queryByRole("button", { name: "Publish as is" })).toBeNull();
  });

  it("AC-8 / PP-8, PP-9: with the box empty, the accepted form replaces the reply box without a reload", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, accepted));
    renderSection({ questions: [partly], user: SELLER_USER });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish as is" })));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/questions/${partly.id}/accept`);
    expect(init?.method).toBe("POST");
    const [item] = questionItems();
    expect(item).toHaveAttribute("data-question-status", "accepted_by_seller");
    expect(item).toHaveTextContent("It was partial damage to the rear bumper.");
    expect(within(item).getByTestId("unanswered-note")).toHaveTextContent(NOTE);
    expect(item).toHaveTextContent("The seller did not add an answer to this part.");
    expect(item).not.toHaveTextContent("sent to the seller");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish as is" })).toBeNull();
  });

  it("PP-8: whatever is typed in the box is not sent, and both buttons wait while it publishes", async () => {
    const answer = deferred<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(answer.promise);
    renderSection({ questions: [partly], user: SELLER_USER });
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "Half written" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish as is" }));

    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
    expect(screen.getByRole("button", { name: "Publish as is" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Publish reply" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Publishing");
    await act(async () => answer.resolve(jsonResponse(200, accepted)));
    expect(questionItems()[0]).toHaveAttribute("data-question-status", "accepted_by_seller");
  });

  it("PP-13: a refusal shows its sentence and keeps the reply box", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(409, { status: 409, code: "question_not_partly_answered", request_id: "r-4" }),
    );
    renderSection({ questions: [partly], user: SELLER_USER });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish as is" })));
    expect(screen.getByRole("alert")).toHaveTextContent("This answer can no longer be published as is.");
    expect(screen.getByLabelText("Your reply")).toBeInTheDocument();
  });

  it("AC-12: a typed reply still publishes as a reply", async () => {
    const replied = { ...partly, status: "answered_by_seller" as const, seller_reply: "Valid until March 2027." };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, replied));
    renderSection({ questions: [partly], user: SELLER_USER });
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "Valid until March 2027." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish reply" })));
    expect(String(fetchMock.mock.calls[0][0])).toBe(`/api/listing/questions/${partly.id}/reply`);
    expect(within(questionItems()[0]).getByTestId("seller-reply")).toHaveTextContent("Valid until March 2027.");
  });

  it("AC-10 / PP-10: signed out, the cited sentences, the note and the seller-added-nothing line; no control", () => {
    renderSection({ questions: [accepted], user: null });
    const [item] = questionItems();
    expect(item.querySelector("li[data-kind=document]")).toHaveTextContent("Insurance claims report, page 2");
    expect(within(item).getByTestId("unanswered-note")).toHaveTextContent("Assistant's note");
    expect(item).toHaveTextContent("The seller did not add an answer to this part.");
    expect(item).not.toHaveTextContent("would answer");
    expect(within(item).queryByRole("button")).toBeNull();
    expect(within(item).queryByRole("textbox")).toBeNull();
  });

  it("AC-10 / PP-10: a Hebrew question says the seller added nothing in Hebrew, on the English page", () => {
    renderSection({ questions: [{ ...accepted, language: "he" }], user: null, locale: "en" });
    const line = questionItems()[0].querySelector("[dir=rtl]");
    expect(line).toHaveAttribute("lang", "he");
    expect(line).toHaveTextContent("המוכר לא הוסיף תשובה לחלק הזה.");
  });

  it("AC-11 / PP-11, PP-12: on both forms the cited block is on the verified tint and the note block on surface-2", () => {
    renderSection({ questions: [partly, { ...accepted, id: "9e000000-0000-4000-8000-0000000000ac" }] });
    for (const item of questionItems()) {
      expect(within(item).getByTestId("cited-answer")).toHaveClass("bg-verified-tint");
      const unanswered = within(item).getByTestId("unanswered-part");
      expect(unanswered).toHaveClass("bg-surface-2");
      expect(unanswered).toContainElement(within(item).getByTestId("unanswered-note"));
      expect(unanswered).toHaveTextContent(/sent to the seller|did not add an answer/);
    }
  });

  it("AC-11 / PP-11: a seller-answered question with sentences has the tinted cited block, no note block", () => {
    const replied = { ...partly, status: "answered_by_seller" as const, seller_reply: "Valid until March 2027." };
    renderSection({ questions: [replied] });
    expect(screen.getByTestId("cited-answer")).toHaveClass("bg-verified-tint");
    expect(screen.queryByTestId("unanswered-part")).toBeNull();
  });

  it("AC-11: answered and not provided questions keep their look", () => {
    renderSection();
    expect(within(itemOf(QUESTION_IDS.answered)).getByTestId("cited-answer")).not.toHaveClass("bg-verified-tint");
    expect(screen.queryByTestId("unanswered-part")).toBeNull();
    const notice = within(itemOf(QUESTION_IDS.notProvided)).getByText(/נשלח למוכר/);
    expect(notice).toHaveAttribute("data-slot", "alert");
  });

  it("AC-9 / PP-9: on the awaiting-reply page, Publish as is takes the card off the list; the last one leaves it empty", async () => {
    const waitingItem = { ...partly, listing_title: { he: "מאזדה 3 שמורה", en: "Mazda 3, test until May" } };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/accept") ? jsonResponse(200, accepted) : jsonResponse(200, { items: [waitingItem] }),
    );
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    await screen.findByText("Were there claims?");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Publish as is" })));
    expect(questionItems()).toHaveLength(0);
    expect(screen.getByText("No questions are waiting for your reply.")).toBeInTheDocument();
  });

  it("PP-13: in Hebrew, the button is worded in Hebrew", () => {
    renderSection({ questions: [partly], user: SELLER_USER, locale: "he" });
    expect(screen.getByRole("button", { name: "פרסום כפי שהיא" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "פרסום התשובה" })).toBeInTheDocument();
  });
});
