import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ListingStatus, QuestionOut, UserOut } from "@/lib/api/types";
import {
  CLAIMS_ANSWER,
  LISTING_IDS,
  liveListing,
  liveListingQuestions,
  question,
  QUESTION_IDS,
  SELLER,
} from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { AwaitingReplies } from "./AwaitingReplies";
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

function renderSection({ questions = liveListingQuestions(NOW), user = null, locale = "en", status = "live" }: SectionOptions = {}) {
  return renderInApp(
    <QuestionsSection
      listingId={LISTING.id}
      listingStatus={status}
      sellerId={SELLER.id}
      initialQuestions={questions}
      documents={LISTING.documents}
      facts={LISTING.facts}
    />,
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
    expect(reply.className).toMatch(/sellerReply/);
    expect(within(reply).getByText("יש שני מפתחות.")).toHaveAttribute("dir", "auto");
  });
});

describe("the question box (Q-1.a)", () => {
  it("AC-32: a signed-in buyer on a live listing gets one box, after the list", () => {
    renderSection({ user: BUYER });
    const boxes = screen.getAllByLabelText("Ask about this car");
    expect(boxes).toHaveLength(1);
    const list = document.querySelector("ul");
    expect(list!.compareDocumentPosition(boxes[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-32: signed out, a link to sign in that comes back here", () => {
    renderSection({ user: null });
    expect(screen.queryByLabelText("Ask about this car")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in to ask a question" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING_IDS.live}`)}`,
    );
  });

  it("AC-32: the seller gets no box", () => {
    renderSection({ user: SELLER_USER });
    expect(screen.queryByLabelText("Ask about this car")).toBeNull();
  });

  it("AC-32: a closed listing shows no box and no sign-in link", () => {
    renderSection({ user: BUYER, status: "closed" });
    expect(screen.queryByLabelText("Ask about this car")).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in to ask a question" })).toBeNull();
  });

  it("AC-32: client checks mirror 3 to 500 characters, before any request", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderSection({ user: BUYER });
    typeQuestion("  ab  ");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByLabelText("Ask about this car")).toHaveAccessibleDescription(/This is too short\./);
    typeQuestion("a".repeat(501));
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByLabelText("Ask about this car")).toHaveAccessibleDescription(/This is too long\./);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-33: sending disables the box and shows progress; a 201 goes to the top and clears the box", async () => {
    const answer = deferred<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(answer.promise);
    renderSection({ user: BUYER });
    typeQuestion("  Were there claims?  ");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    const box = screen.getByLabelText("Ask about this car");
    expect(box).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Looking for the answer in this listing's sources");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/listings/${LISTING_IDS.live}/questions`);
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Were there claims?" });

    await act(async () => answer.resolve(jsonResponse(201, askedQuestion("answered"))));
    expect(questionItems()).toHaveLength(4);
    expect(questionItems()[0]).toHaveTextContent("Were there claims?");
    expect(questionItems()[0]).toHaveTextContent("Insurance claims report, page 2");
    expect(box).toBeEnabled();
    expect(box).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it.each([
    ["declined", "This question is not about the car, so it was not answered."],
    ["failed", "The answer could not be prepared. Try again in a moment."],
  ] as const)("AC-33: a %s result is shown under the box only", async (status, sentence) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, askedQuestion(status)));
    renderSection({ user: BUYER });
    typeQuestion("Were there claims?");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));

    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(questionItems()).toHaveLength(3);
    expect(questionItems().some((item) => item.textContent?.includes(sentence))).toBe(false);
  });

  it("AC-33: a 429 says how long to wait, from Retry-After, and keeps the text", async () => {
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

  it("AC-33: a 503 shows its sentence and keeps the text", async () => {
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

describe("questions waiting on my listings (Q-4.b)", () => {
  const waiting = [
    { ...askedQuestion("not_provided", { id: "9e000000-0000-4000-8000-0000000000b1", text: "Oldest question" }), listing_title: "מאזדה 3 שמורה" },
    {
      ...askedQuestion("not_provided", { id: "9e000000-0000-4000-8000-0000000000b2", text: "Newer question", listing_id: LISTING_IDS.endingSoon }),
      listing_title: "Toyota Corolla hybrid",
    },
  ];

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
    expect(within(items[0]).getByRole("link", { name: "מאזדה 3 שמורה" })).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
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
