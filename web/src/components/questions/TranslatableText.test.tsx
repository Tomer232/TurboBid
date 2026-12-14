import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { QuestionOut, UserOut } from "@/lib/api/types";
import { liveListing, question, SELLER } from "../../../test/fixtures.mjs";
import { comparedCarOf } from "@/lib/conversation";
import { jsonResponse, renderInApp } from "../../../test/render";
import { AwaitingReplies } from "./AwaitingReplies";
import { CarQuestions } from "./CarQuestions";
import { QuestionsSection } from "./QuestionsSection";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const LISTING = liveListing(NOW);
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const CREATED_AT = new Date(NOW).toISOString();

const HEBREW_QUESTION: QuestionOut = question({
  id: "9e000000-0000-4000-8000-0000000000c1",
  text: "כמה ידיים היו לרכב?",
  language: "he",
  createdAt: CREATED_AT,
  status: "not_provided",
});
const ENGLISH_QUESTION: QuestionOut = question({
  id: "9e000000-0000-4000-8000-0000000000c2",
  text: "Any accidents?",
  language: "en",
  createdAt: CREATED_AT,
  status: "answered_by_seller",
  reply: "No accidents.",
});
const TRANSLATED = "How many owners has the car had?";

function renderSection(user: UserOut | null, questions: QuestionOut[] = [HEBREW_QUESTION, ENGLISH_QUESTION]) {
  return renderInApp(
    <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={questions} car={comparedCarOf(LISTING, "Mazda 3")}>
      <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
    </CarQuestions>,
    { user, locale: "en" },
  );
}

function item(questionId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`#question-${questionId}`);
  if (!found) throw new Error(`no question ${questionId}`);
  return found;
}

function translateButton(questionId: string) {
  return within(item(questionId)).getByRole("button", { name: /^Translate / });
}

describe("Translate on user-written text (spec 040b)", () => {
  it("TR-AC-3: on /en a Hebrew question offers Translate and an English one does not; a seller reply always does", () => {
    renderSection(BUYER);

    expect(translateButton(HEBREW_QUESTION.id)).toBeInTheDocument();
    const english = item(ENGLISH_QUESTION.id);
    const buttons = within(english).getAllByRole("button", { name: /^Translate / });
    expect(buttons).toHaveLength(1);
    expect(within(english).getByTestId("seller-reply")).toContainElement(buttons[0]);
  });

  it("TR-AC-3: signed out, no Translate is shown", () => {
    renderSection(null);

    expect(screen.queryByRole("button", { name: /^Translate / })).toBeNull();
  });

  it("TR-AC-3: a question waiting for the seller's reply offers Translate", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { items: [{ ...HEBREW_QUESTION, listing_title: { he: "מאזדה 3", en: "Mazda 3" } }] }),
    );
    renderInApp(<AwaitingReplies />, { user: { ...SELLER, locale: "en" }, locale: "en" });

    expect(await screen.findByText(HEBREW_QUESTION.text)).toBeInTheDocument();
    expect(translateButton(HEBREW_QUESTION.id)).toBeInTheDocument();
  });

  it("TR-AC-4: one request shows the translation in place; Show original restores it with no request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { text: TRANSLATED }));
    renderSection(BUYER);

    await act(async () => fireEvent.click(translateButton(HEBREW_QUESTION.id)));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/listing/questions/${HEBREW_QUESTION.id}/translation`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ part: "question", target: "en" });
    const shown = within(item(HEBREW_QUESTION.id));
    expect(shown.getByText(TRANSLATED)).toBeInTheDocument();
    expect(shown.queryByText(HEBREW_QUESTION.text)).toBeNull();

    fireEvent.click(shown.getByRole("button", { name: /^Show original / }));

    expect(shown.getByText(HEBREW_QUESTION.text)).toBeInTheDocument();
    expect(shown.queryByText(TRANSLATED)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("TR-AC-4: the button is disabled while the call runs", async () => {
    let answer!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderSection(BUYER);

    fireEvent.click(translateButton(HEBREW_QUESTION.id));

    expect(within(item(HEBREW_QUESTION.id)).getByRole("button", { name: /^Translating / })).toBeDisabled();
    await act(async () => answer(jsonResponse(200, { text: TRANSLATED })));
  });

  it("TR-AC-4: a failing request shows the error and keeps the original; pressing again retries", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(503, { status: 503, code: "model_unavailable", request_id: "r-1" }))
      .mockResolvedValueOnce(jsonResponse(200, { text: TRANSLATED }));
    renderSection(BUYER);

    await act(async () => fireEvent.click(translateButton(HEBREW_QUESTION.id)));

    const shown = within(item(HEBREW_QUESTION.id));
    expect(shown.getByRole("alert")).toHaveTextContent("The translation could not be made. Try again.");
    expect(shown.getByText(HEBREW_QUESTION.text)).toBeInTheDocument();

    await act(async () => fireEvent.click(translateButton(HEBREW_QUESTION.id)));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shown.getByText(TRANSLATED)).toBeInTheDocument();
    expect(shown.queryByRole("alert")).toBeNull();
  });

  it("TR-2: a seller reply is translated as the reply part", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { text: "אין תאונות." }));
    renderSection(BUYER);

    await act(async () => fireEvent.click(translateButton(ENGLISH_QUESTION.id)));

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ part: "reply", target: "en" });
    expect(within(item(ENGLISH_QUESTION.id)).getByTestId("seller-reply")).toHaveTextContent("אין תאונות.");
  });
});
