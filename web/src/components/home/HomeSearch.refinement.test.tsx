import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { FindOut, UserOut } from "@/lib/api/types";
import { findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

// 063C C3/C5: a typed reply carries the earlier words, through a question, an empty search,
// a language switch, a removed criterion and a search brought back from the history.

const route = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };

// 063D V01 to V03 and V07, V08, in the visitor's own words.
const WORDS = {
  en: {
    v01: "My wife wants a big family car that's fun.",
    v02: "Also a sunroof, up to 600k.",
    v03: "Now make the roof optional.",
    v07: "Dad drives at night, hates parking and tows a trailer.",
    v08: "900 kg loaded, with brakes.",
  },
  he: {
    v01: "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו",
    v02: "וגם גג שמש, עד 600 אלף",
    v03: "עכשיו הגג רק בגדר העדפה",
    v07: "אבא נוהג בלילה, שונא לחנות וגורר נגרר",
    v08: "900 קילו כולל המטען, עם בלמים",
  },
} as const;

afterEach(() => {
  vi.restoreAllMocks();
});

/** The logo's reset, and a history turn brought back, as the header and transcript call them. */
function Controls() {
  const { resetActiveView, restoreSearch, turns } = useConversation();
  return (
    <>
      <button type="button" onClick={resetActiveView}>logo</button>
      {turns.map((turn, index) =>
        turn.kind === "search" ? (
          <button key={turn.id} type="button" onClick={() => restoreSearch(turn)}>{`history ${index}`}</button>
        ) : null,
      )}
    </>
  );
}

function app(locale: Locale) {
  route.pathname = `/${locale}`;
  return (
    <SessionContext.Provider value={{ user: BUYER, setUser: vi.fn() }}>
      <ConversationProvider>
        <NextIntlClientProvider key={locale} locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            <Controls />
            <HomeSearch>
              <p>the browsing view</p>
            </HomeSearch>
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </ConversationProvider>
    </SessionContext.Provider>
  );
}

const found = (locale: Locale, overrides: Partial<FindOut> = {}): FindOut => ({ ...findAnswer(NOW, locale), ...overrides });
const asked = (locale: Locale, question: string): FindOut =>
  found(locale, { results: [], clarification: { question, choices: [] } });
const empty = (locale: Locale): FindOut => found(locale, { results: [] });

/** Answers each search in turn and records the words each one sent. */
function answerSearches(...answers: FindOut[]) {
  const sent: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)).text);
    return jsonResponse(200, answers[sent.length - 1] ?? answers[answers.length - 1]);
  });
  return sent;
}

async function search(words: string) {
  fireEvent.change(document.querySelector("#chat-bar input")!, { target: { value: words } });
  await act(async () => fireEvent.submit(document.querySelector<HTMLFormElement>("#chat-bar")!));
}

describe.each(["en", "he"] as const)("063C in %s: typed refinements keep the earlier words", (locale) => {
  const words = WORDS[locale];
  const other: Locale = locale === "en" ? "he" : "en";

  it("V01 to V03: each refinement carries every earlier line, across a language switch", async () => {
    const sent = answerSearches(found(locale), found(locale), found(other));
    const view = render(app(locale));
    await search(words.v01);
    await search(words.v02);
    view.rerender(app(other));
    await search(words.v03);
    expect(sent).toEqual([words.v01, `${words.v01}\n${words.v02}`, `${words.v01}\n${words.v02}\n${words.v03}`]);
  });

  it("V07 to V08: an answer to a question without choices continues the question's search", async () => {
    const sent = answerSearches(asked(locale, "How heavy is the trailer, and does it have brakes?"), found(locale));
    const view = render(app(locale));
    await search(words.v07);
    view.rerender(app(other));
    await search(words.v08);
    expect(sent).toEqual([words.v07, `${words.v07}\n${words.v08}`]);
  });

  it("after a search with cars, the question's words still lead the reply and the cars stay", async () => {
    const sent = answerSearches(found(locale), asked(locale, "Which trailer?"), found(locale));
    render(app(locale));
    await search(words.v01);
    await search(words.v07.split(",")[0]);
    expect(document.querySelectorAll("[data-listing-card], article").length).toBeGreaterThan(0);
    await search(words.v08);
    const question = `${words.v01}\n${words.v07.split(",")[0]}`;
    expect(sent).toEqual([words.v01, question, `${question}\n${words.v08}`]);
  });

  it("a search brought back from the history asks again, and the reply continues it", async () => {
    const question = asked(locale, "How heavy is the trailer?");
    const sent = answerSearches(question, found(locale), question, found(locale));
    render(app(locale));
    await search(words.v07);
    await search(words.v08);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "history 0" })));
    await search(words.v08);
    expect(sent).toEqual([words.v07, `${words.v07}\n${words.v08}`, words.v07, `${words.v07}\n${words.v08}`]);
  });

  it("the logo and a new search of its own each drop an open question", async () => {
    const sent = answerSearches(asked(locale, "How heavy?"), asked(locale, "How heavy?"), found(locale), found(locale));
    render(app(locale));
    await search(words.v07);
    fireEvent.click(screen.getByRole("button", { name: "logo" }));
    await search(words.v08);
    await search(words.v07);
    await search(words.v01); // seven or more words, no "also": a search of its own
    expect(sent).toEqual([words.v07, words.v08, words.v07, words.v01]);
  });
});

describe("063C: refinements after an empty search and after a removed criterion", () => {
  it("a long refinement led by 'also' continues an empty search; a short one the last cars", async () => {
    const also = "Also it has to have a reverse camera and automatic high beams";
    const sent = answerSearches(found("en"), empty("en"), found("en"), empty("en"), found("en"));
    render(app("en"));
    await search("SUV");
    await search("I need a really quiet one for my long night drives");
    await search(also);
    await search("A completely different car with seven seats please");
    await search("automatic");
    expect(sent).toEqual([
      "SUV",
      "I need a really quiet one for my long night drives",
      `I need a really quiet one for my long night drives\n${also}`,
      "A completely different car with seven seats please",
      "automatic",
    ]);
  });

  it("a refinement after removing a criterion continues the search the chips rebuilt", async () => {
    const criteria = [
      { key: "catalog:catalog.halon_bagg_ind.eq.true", label: "sunroof (roof window)" },
      { key: "prefer.signal.night", label: "preferably good for night driving" },
    ];
    const sent = answerSearches(
      found("en", { filters: {}, criteria }),
      found("en", { filters: {}, criteria: criteria.slice(1) }),
      found("en", { filters: {}, criteria: criteria.slice(1) }),
    );
    render(app("en"));
    await search(WORDS.en.v07);
    await act(async () => fireEvent.click(document.querySelector('[data-filter="catalog:catalog.halon_bagg_ind.eq.true"] button')!));
    await search("under 80k");
    expect(sent).toEqual([WORDS.en.v07, "preferably good for night driving", "preferably good for night driving\nunder 80k"]);
  });

  it("an oversized combined reply is not sent and the words stay in the bar", async () => {
    const sent = answerSearches(asked("en", "How heavy is the trailer?"));
    render(app("en"));
    await search(`${"tows a trailer ".repeat(32)}`.trim());
    await search(WORDS.en.v08);
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("This is too long.");
    expect(document.querySelector("#chat-bar input")).toHaveValue(WORDS.en.v08);
  });
});
