import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ListingStatus, QuestionOut, UserOut } from "@/lib/api/types";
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
import { jsonResponse, renderInApp } from "../../../test/render";
import { AwaitingReplies } from "./AwaitingReplies";
import { CarQuestions } from "./CarQuestions";
import { QuestionsSection } from "./QuestionsSection";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const LISTING = liveListing(NOW);
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "he" };

interface SectionOptions {
  questions?: QuestionOut[];
  user?: UserOut | null;
  locale?: "he" | "en";
  status?: ListingStatus;
}

/** The Q&A list and the chat bar as the car page puts them together. */
function renderSection({ questions = liveListingQuestions(NOW), user = null, locale = "en", status = "live" }: SectionOptions = {}) {
  return renderInApp(
    <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live={status === "live"} initialQuestions={questions}>
      <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
    </CarQuestions>,
    { user, locale },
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

  it("AC-31: not provided is worded in the question's language, with the document that would answer", () => {
    renderSection({ locale: "en" });
    const notProvided = itemOf(QUESTION_IDS.notProvided).querySelector<HTMLElement>("[lang]");
    expect(notProvided).toHaveAttribute("lang", "he");
    expect(notProvided).toHaveAttribute("dir", "rtl");
    expect(notProvided).toHaveTextContent("המסמכים של המודעה לא עונים על זה. השאלה נשלחה למוכר.");
    expect(notProvided).toHaveTextContent("מסמך שיענה על השאלה: דוח תביעות ביטוח.");
  });

  it("AC-31: an English question on the Hebrew page is worded in English", () => {
    const english = askedQuestion("not_provided", { suggested_document_type: "inspection_report" });
    renderSection({ questions: [english], locale: "he" });
    const notProvided = questionItems()[0].querySelector<HTMLElement>("[lang]");
    expect(notProvided).toHaveAttribute("lang", "en");
    expect(notProvided).toHaveTextContent(
      "This listing's documents do not answer this. The question was sent to the seller. A document that would answer it: Inspection report.",
    );
  });

  it("AC-31: without a suggested document, only that it was sent to the seller", () => {
    renderSection({ questions: [askedQuestion("not_provided")] });
    expect(questionItems()[0]).toHaveTextContent("The question was sent to the seller.");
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

describe("the chat bar on the car page (CB-1, CP-13, CP-14, Q-1.a)", () => {
  it("AC-5: one input with the car's placeholder and one Ask button, after the list", () => {
    renderSection({ user: BUYER });
    const inputs = screen.getAllByLabelText("Ask about this car");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveAttribute("placeholder", "Type your question about this car");
    expect(screen.getAllByRole("button", { name: "Ask" })).toHaveLength(1);
    const list = document.querySelector("ul");
    expect(list!.compareDocumentPosition(inputs[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-5: in Hebrew, the placeholder and the button are worded in Hebrew", () => {
    renderSection({ user: BUYER, locale: "he" });
    expect(screen.getByLabelText("שאלה על הרכב")).toHaveAttribute("placeholder", "הקלידו כאן שאלה על הרכב");
    expect(screen.getByRole("button", { name: "שליחת השאלה" })).toBeInTheDocument();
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
    renderSection({ user: null });
    typeQuestion("Were there claims?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(screen.getByRole("link", { name: "Sign in to ask a question" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING_IDS.live}`)}`,
    );
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("Were there claims?");
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Were there claims?" });

    await act(async () => answer.resolve(jsonResponse(201, askedQuestion("answered"))));
    expect(questionItems()).toHaveLength(4);
    expect(questionItems()[0]).toHaveTextContent("Were there claims?");
    expect(questionItems()[0]).toHaveTextContent("Insurance claims report, page 2");
    const toSources = screen.getByRole("link", { name: "See the answer's sources" });
    expect(toSources).toHaveAttribute("href", `#${questionItems()[0].id}`);
    expect(toSources.closest("[data-testid=answer-card]")).toHaveTextContent("The insurance claims report lists one claim.");
    expect(screen.getByLabelText("Ask about this car")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("");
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

  it("AC-26: a 503 shows its sentence and keeps the text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(503, { status: 503, code: "ai_unavailable", request_id: "r-2" }),
    );
    renderSection({ user: BUYER, locale: "he" });
    fireEvent.change(screen.getByLabelText("שאלה על הרכב"), { target: { value: "האם היו תביעות?" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "שליחת השאלה" })));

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
    expect(item).toHaveTextContent(
      "The part not answered was sent to the seller. A document that would answer it: Inspection report.",
    );
    expect(item).not.toHaveTextContent("do not answer this");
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

describe("readable fact citations (spec 033 CL-1 to CL-3)", () => {
  function citing(factId: string, quote: string): QuestionOut {
    return askedQuestion("answered", {
      sentences: [{ text: "From the registry.", citations: [{ source_id: `fact:${factId}`, kind: "fact", scope: "listing", quote }] }],
    });
  }

  function citationOf(factId: string, quote: string, locale: "he" | "en"): HTMLElement {
    renderSection({ questions: [citing(factId, quote)], locale });
    return document.querySelector<HTMLElement>("li[data-kind=fact]")!;
  }

  it.each([
    ["en", FACTS.registryReverseCamera, "safety.reverse_camera: true", "Reverse camera: Yes", "Ministry of Transport registry"],
    ["he", FACTS.registryReverseCamera, "safety.reverse_camera: true", "מצלמת רוורס: כן", "מאגר משרד התחבורה"],
    ["en", FACTS.registryFuel, "fuel: petrol", "Fuel: Petrol", "Ministry of Transport registry"],
    ["he", FACTS.registryFuel, "fuel: petrol", "דלק: בנזין", "מאגר משרד התחבורה"],
    ["en", FACTS.registryListPrice, "list_price_nis: 302600", "List price when new (₪): 302600", "Ministry of Transport registry"],
    ["he", FACTS.registryListPrice, "list_price_nis: 302600", "מחיר מחירון כחדש (₪): 302600", "מאגר משרד התחבורה"],
  ] as const)("AC-12: in %s, %s reads as its label and value and keeps its registry line", (locale, factId, quote, readable, registry) => {
    const citation = citationOf(factId, quote, locale);
    expect(within(citation).getByTestId("cited-fact")).toHaveTextContent(readable);
    expect(citation).not.toHaveTextContent(quote);
    expect(citation).toHaveTextContent(registry);
  });

  it("CL-2: a number or other stored text is isolated for bidi, as the quote is", () => {
    const citation = citationOf(FACTS.registryListPrice, "list_price_nis: 302600", "he");
    expect(within(citation).getByText("302600")).toHaveAttribute("dir", "auto");
  });

  it("AC-13 / CL-3: a fact without a label shows its stored quote exactly as before", () => {
    const citation = citationOf(FACTS.sellerMileage, "mileage: 86400", "en");
    expect(within(citation).getByText("mileage: 86400").tagName).toBe("BDI");
    expect(citation.querySelector("q")).toHaveTextContent("mileage: 86400");
    expect(within(citation).queryByTestId("cited-fact")).toBeNull();
    expect(citation).toHaveTextContent("Stated by the seller");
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

  it("says so when nothing is waiting", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [] }));
    renderInApp(<AwaitingReplies />, { user: SELLER_USER });
    expect(await screen.findByText("No questions are waiting for your reply.")).toBeInTheDocument();
  });
});
