import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { TurnReply } from "@/components/conversation/TurnReply";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { FindOut, FindResultOut } from "@/lib/api/types";
import { asCard, endingSoonListing } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

// 065S (Q-11, Q-12, Q-14, DJ-5, W-1): the reply and results agree on criteria, count and order.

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

afterEach(() => {
  vi.restoreAllMocks();
});

/** The search turns of the conversation, as the transcript shows them, each with its way back. */
function Conversation() {
  const { turns, restoreSearch } = useConversation();
  return (
    <section aria-label="conversation">
      {turns.map((turn, index) => (
        <div key={turn.id} data-turn={index}>
          <TurnReply turn={turn} onRestore={restoreSearch} />
        </div>
      ))}
    </section>
  );
}

function renderApp(locale: Locale) {
  route.pathname = `/${locale}`;
  return render(
    <SessionContext.Provider value={{ user: null, setUser: vi.fn() }}>
      <ConversationProvider>
        <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            <Conversation />
            <HomeSearch>
              <p>the browsing view</p>
            </HomeSearch>
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </ConversationProvider>
    </SessionContext.Provider>,
  );
}

/** The nth match, at its own current price. */
function match(n: number, price = 50_000 + n * 1_000): FindResultOut {
  return { listing: { ...asCard(endingSoonListing(NOW)), id: `car-${n}`, current_price: price }, why: `why ${n}` };
}

/** An answer with `count` matches, the first five as results, the rest as more. */
function answer(count: number, overrides: Partial<FindOut> = {}, locale: Locale = "en"): FindOut {
  const all = Array.from({ length: count }, (_, index) => match(index + 1));
  return {
    filters: {}, intent: "find", language: locale, ranking: "blended",
    results: all.slice(0, 5), more: all.slice(5), ...overrides,
  };
}

/** Answers each request in turn and records each one: the words of a find, or a listings URL. */
function answerRequests(...answers: unknown[]) {
  const sent: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    sent.push(init?.body ? JSON.parse(String(init.body)).text : String(url));
    return jsonResponse(200, answers[sent.length - 1] ?? answers[answers.length - 1]);
  });
  return sent;
}

async function search(words: string) {
  fireEvent.change(document.querySelector("#chat-bar input")!, { target: { value: words } });
  await act(async () => fireEvent.submit(document.querySelector<HTMLFormElement>("#chat-bar")!));
}

const conversation = () => screen.getByRole("region", { name: "conversation" });
const reply = (index = 0) => conversation().querySelector<HTMLElement>(`[data-turn="${index}"] [data-agent-answer]`)!;
const heading = () => screen.getByRole("heading", { level: 1 });
/** The removable chips of the results, by their text. */
const resultChips = () => [...document.querySelectorAll("li[data-filter]")]
  .filter((chip) => chip.querySelector("button"))
  .map((chip) => chip.querySelector("span")!.textContent);
const understoodChips = (index = 0) => [...reply(index).querySelectorAll("[data-understood] li")].map((chip) => chip.textContent);
const removeChip = (filter: string) =>
  act(async () => fireEvent.click(document.querySelector(`li[data-filter="${filter}"] button`)!));
/** A price as the page writes it, with its direction marks dropped. */
const plain = (text: string | null) => (text ?? "").replace(/[‎‏]/g, "").replace(/\s/g, " ");

const HYBRID_BUDGET = { fuel: ["hybrid_petrol", "hybrid_diesel"], max_price: 60_000 } satisfies FindOut["filters"];

describe("065S S1: compact chips, in both surfaces", () => {
  it.each([
    ["he", "היברידי עד 60,000 ₪", ["עד 60,000 ₪", "היברידי"]],
    ["en", "hybrid up to 60k", ["Up to ₪60,000", "Hybrid"]],
  ] as const)("%s: both hybrid fuels read as one chip beside the price", async (locale, words, chips) => {
    answerRequests(answer(37, { filters: HYBRID_BUDGET, total_matches: 37 }, locale));
    renderApp(locale);
    await search(words);

    expect(resultChips().map(plain)).toEqual(chips);
    expect(understoodChips().map(plain)).toEqual(chips);
  });

  it.each([
    [["hybrid_petrol"], "היברידי, בנזין"],
    [["hybrid_petrol", "petrol", "hybrid_diesel"], "היברידי או בנזין"],
    [["electric", "hybrid_diesel", "hybrid_petrol"], "חשמלי או היברידי"],
  ] as const)("a precise or mixed set keeps every fuel: %j", async (fuel, label) => {
    answerRequests(answer(3, { filters: { fuel: [...fuel] } }, "he"));
    renderApp("he");
    await search("רכב");

    expect(resultChips()).toEqual([label]);
  });

  it("removing the hybrid chip drops both hybrids from what is searched next", async () => {
    const sent = answerRequests(
      answer(37, { filters: HYBRID_BUDGET, total_matches: 37 }, "he"),
      { items: [], total: 0, page: 1, per_page: 24 },
    );
    renderApp("he");
    await search("היברידי עד 60,000 ₪");
    await removeChip("fuel");

    const listings = new URL(sent[1], "http://localhost");
    expect(listings.searchParams.getAll("fuel")).toEqual([]);
    expect(listings.searchParams.get("max_price")).toBe("60000");
  });

  it("removing the price keeps the hybrid and the order, read back as words", async () => {
    const sort = { key: "sort", label: "הכי זול קודם" };
    const sent = answerRequests(
      answer(37, { filters: HYBRID_BUDGET, criteria: [sort], sort: "price_asc", total_matches: 37 }, "he"),
      answer(40, { filters: { fuel: HYBRID_BUDGET.fuel }, criteria: [sort], sort: "price_asc", total_matches: 40 }, "he"),
    );
    renderApp("he");
    await search("היברידי עד 60,000 ₪ הכי זול");
    await removeChip("max_price");

    expect(sent[1]).toBe("הכי זול קודם, היברידי");
    expect(heading()).toHaveTextContent("40 רכבים במכירה מתאימים, הזולים ראשונים");
  });
});

describe.each(["en", "he"] as const)("065S S2 in %s: one total, in the reply and the results", (locale) => {
  const COPY = {
    en: {
      words: "hybrid up to 60k",
      reply37: "Found 37 matching live cars. Here are the 5 best matches.",
      heading37: "37 live cars match, best first",
      more32: "Show 32 more matches",
    },
    he: {
      words: "היברידי עד 60,000 ₪",
      reply37: "מצאתי 37 רכבים פעילים שמתאימים. הנה 5 המומלצים ביותר.",
      heading37: "37 רכבים במכירה מתאימים, הטובים ביותר ראשונים",
      more32: "הצגת 32 רכבים מתאימים נוספים",
    },
  }[locale];

  it("37 eligible, five shown: the reply, the heading and the button agree; Show more sends nothing", async () => {
    const sent = answerRequests(answer(37, { filters: HYBRID_BUDGET, total_matches: 37 }, locale));
    renderApp(locale);
    await search(COPY.words);

    expect(reply()).toHaveTextContent(COPY.reply37);
    expect(heading()).toHaveTextContent(COPY.heading37);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: COPY.more32 })));
    expect(within(screen.getByRole("list", { name: heading().textContent! })).getAllByRole("article")).toHaveLength(37);
    expect(reply()).toHaveTextContent(COPY.reply37);
    expect(sent).toHaveLength(1);
  });

  it("a restored turn says what it said, and its search is sent again", async () => {
    const sent = answerRequests(
      answer(37, { filters: HYBRID_BUDGET, total_matches: 37 }, locale),
      answer(2, {}, locale),
      answer(37, { filters: HYBRID_BUDGET, total_matches: 37 }, locale),
    );
    renderApp(locale);
    await search(COPY.words);
    await search("a completely different car with seven seats please");
    const showResults = locale === "en" ? "Show these results" : "הצגת התוצאות האלה";
    await act(async () => fireEvent.click(within(reply(0).parentElement!).getByRole("button", { name: showResults })));

    expect(sent).toEqual([COPY.words, "a completely different car with seven seats please", COPY.words]);
    expect(reply(0)).toHaveTextContent(COPY.reply37);
    expect(heading()).toHaveTextContent(COPY.heading37);
  });
});

describe("065S S4: refinements keep applied preferences and ordering", () => {
  it.each([
    ["en", "cheapest family car under 60k", "Cheapest first", "preferably a sunroof", "family car", "automatic"],
    ["he", "רכב משפחתי הכי זול עד 60 אלף", "הכי זול קודם", "עדיף גג שמש", "רכב משפחתי", "אוטומטי"],
  ] as const)("%s: removing the budget preserves family even without a seat limit", async (locale, words, order, preference, family, refinement) => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    const criteria = [{ key: "family", label: family }, { key: "sort", label: order }, { key: "prefer.roof", label: preference }];
    const applied = { criteria, family: true, sort: "price_asc" } as const;
    const sent = answerRequests(
      answer(2, { ...applied, filters: { max_price: 60_000 } }, locale),
      answer(3, { ...applied, notices: ["New warning"] }, locale),
      answer(1, { ...applied, filters: { gearbox: "automatic" } }, locale),
    );
    renderApp(locale);
    await search(words);
    await removeChip("max_price");
    expect(screen.getByText("New warning")).toBeInTheDocument();
    expect(resultChips()).toEqual([family, order, preference]);
    await search(refinement);
    const surviving = [order, preference, family].join(", ");
    expect(sent).toEqual([words, surviving, surviving + "\n" + refinement]);
    expect(understoodChips(1)).toEqual(resultChips());
    expect(resultChips().filter((label) => label === order)).toHaveLength(1);
  });
});

describe("065S S2: counts at each size", () => {
  it.each([
    [0, undefined, "No live car matches.", null],
    [1, 1, "Found one matching live car.", "1 live car matches"],
    [3, 3, "Found 3 matching live cars.", "3 live cars match, best first"],
    [5, 5, "Found 5 matching live cars.", "5 live cars match, best first"],
    [200, 250, "Found 250 matching live cars. Here are the 5 best matches.", "250 live cars match, best first"],
  ] as const)("%i returned of %s eligible", async (returned, total, said, shown) => {
    answerRequests(answer(returned, { total_matches: total }));
    renderApp("en");
    await search("hybrid");

    expect(reply().querySelector("p.text-agent-ink")).toHaveTextContent(new RegExp(`^${said.replace(/\./g, "\\.")}$`));
    if (shown) expect(heading()).toHaveTextContent(new RegExp(`^${shown}$`));
    else expect(screen.getByText("No live car matches this right now.")).toBeInTheDocument();
  });

  it("past 200 the button names only the cars it reveals", async () => {
    answerRequests(answer(200, { total_matches: 250 }));
    renderApp("en");
    await search("hybrid");

    expect(screen.getByRole("button", { name: "Show 195 more matches" })).toBeInTheDocument();
  });

  it("an older answer without a total counts what came back, without claiming it is all", async () => {
    answerRequests(answer(8));
    renderApp("en");
    await search("hybrid");

    expect(reply()).toHaveTextContent("Your search returned 8 matching live cars. Here are the 5 best matches.");
    expect(reply()).not.toHaveTextContent("Found");
    expect(heading()).toHaveTextContent("8 matching live cars returned, best first");
  });
});

describe("065S S3: the order applied, said plainly", () => {
  // The public criteria and notices from 065P's answer_find_request, with synthetic cards.
  it.each([
    ["en", "cheapest family car", "family car", "cheapest first", "Cheapest first, across every matching car (240).", "Show 195 more matches"],
    ["he", "רכב המשפחה הזול ביותר", "רכב משפחתי", "הכי זול קודם", "הכי זול קודם, מתוך כל הרכבים המתאימים (240).", "הצגת 195 רכבים מתאימים נוספים"],
  ] as const)("%s: one family and one order across 240 matches, including an unbid leader", async (locale, words, family, order, notice, more) => {
    const response = answer(200, {
      filters: { min_seats: 5 }, family: true, sort: "price_asc", total_matches: 240, ranking: "trust_only",
      criteria: [{ key: "family", label: family }, { key: "sort", label: order }],
      notices: [notice],
    }, locale);
    response.results[0].listing.current_price = null;
    response.results[0].listing.starting_price = 48_000;
    const sent = answerRequests(response, answer(1, { criteria: [{ key: "sort", label: order }], sort: "price_asc" }, locale));
    renderApp(locale);
    await search(words);
    expect(reply()).toHaveTextContent(notice);
    expect(reply()).toHaveTextContent("48,000");
    expect(reply()).not.toHaveTextContent(/Sorted |מסודרים/);
    expect(heading()).toHaveTextContent("240");
    expect(resultChips()).toHaveLength(2);
    expect(understoodChips()).toEqual(resultChips());
    expect(resultChips()[1]).toBe(order);
    expect(screen.getAllByRole("article")).toHaveLength(5);
    expect(screen.getByRole("button", { name: more })).toBeInTheDocument();
    await removeChip("family");
    expect(sent).toEqual([words, order]);
    expect(resultChips()).toEqual([order]);
  });

  const CHEAPEST_FAMILY = (locale: Locale, label: string) =>
    answer(12, {
      filters: { min_seats: 5 }, family: true, sort: "price_asc", total_matches: 12,
      criteria: [{ key: "family", label: locale === "he" ? "רכב משפחתי" : "family car" }, { key: "sort", label }],
      results: [match(1, 48_000), match(2, 51_000), match(3, 53_000), match(4, 60_000), match(5, 61_000)],
    }, locale);

  it("he: the cheapest family car, with its real lowest price, the family and the order", async () => {
    answerRequests(CHEAPEST_FAMILY("he", "הכי זול קודם"));
    renderApp("he");
    await search("רכב המשפחה הזול ביותר");

    expect(plain(reply().textContent)).toContain(
      "מצאתי 12 רכבי משפחה שמתאימים. מסודרים: הזולים ראשונים. המחיר הנוכחי הנמוך ביותר: 48,000 ₪.",
    );
    expect(understoodChips()).toEqual(["רכב משפחתי, לפחות 5 מושבים", "הכי זול קודם"]);
    expect(heading()).toHaveTextContent("12 רכבים במכירה מתאימים, הזולים ראשונים");
    const cards = within(screen.getByRole("list", { name: heading().textContent! })).getAllByRole("article");
    expect(cards[0]).toHaveTextContent("הזול ביותר");
    expect(screen.queryByText("ההתאמה הטובה ביותר")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("פורש כ");
    expect(document.body).not.toHaveTextContent("price_asc");
  });

  it("removing the order keeps the family car; removing the family car keeps the order", async () => {
    const sent = answerRequests(CHEAPEST_FAMILY("he", "הכי זול קודם"), answer(30, { filters: { min_seats: 5 }, family: true, total_matches: 30 }, "he"));
    renderApp("he");
    await search("רכב המשפחה הזול ביותר");
    await removeChip("sort");
    expect(sent[1]).toBe("רכב משפחתי");
    expect(heading()).toHaveTextContent("רכבים במכירה מתאימים, הטובים ביותר ראשונים");
    expect(within(screen.getByRole("list", { name: heading().textContent! })).getAllByRole("article")[0]).toHaveTextContent("ההתאמה הטובה ביותר");

    const again = answerRequests(CHEAPEST_FAMILY("he", "הכי זול קודם"), answer(30, { sort: "price_asc", criteria: [{ key: "sort", label: "הכי זול קודם" }] }, "he"));
    await search("רכב המשפחה הזול ביותר");
    await removeChip("family");
    expect(again[1]).toBe("הכי זול קודם");
  });

  describe.each([
    ["en", "year_desc", "newest first", "newest first", "Newest"],
    ["en", "year_asc", "oldest first", "oldest first", "Oldest"],
    ["he", "year_desc", "הכי חדש קודם", "החדשים ראשונים", "החדש ביותר"],
    ["he", "year_asc", "הכי ישן קודם", "הוותיקים ראשונים", "הוותיק ביותר"],
  ] as const)("065S S3: %s %s", (locale, sort, order, description, label) => {
    it.each(["unknown", "personal import", "known"])("keeps the order with a %s lead year", async (year) => {
      const response = answer(2, { sort, total_matches: 2, criteria: [{ key: "sort", label: order }] }, locale);
      for (const [index, { listing }] of response.results.entries()) {
        if (year === "personal import" && index === 0) {
          listing.car = { status: "personal_import", plate: listing.plate };
        } else if ("year" in listing.car && (year !== "known" || index > 0)) {
          listing.car = { ...listing.car, year: null };
        }
      }
      answerRequests(response);
      renderApp(locale);
      await search(order);

      expect(heading()).toHaveTextContent(description);
      expect(resultChips()).toEqual([order]);
      expect(understoodChips()).toEqual([order]);
      const [lead, next] = screen.getAllByRole("article");
      expect(within(lead).queryByText(label) !== null).toBe(year === "known");
      const frame = lead.querySelector('[data-slot="card"]')!;
      expect(frame.classList.contains("border-top-pick")).toBe(year === "known");
      expect(frame.classList.contains("shadow-top-pick")).toBe(year === "known");
      expect(within(next).queryByText(label)).toBeNull();
    });
  });

  it("en: newest first is said as an order, with no price claim and no top match", async () => {
    answerRequests(answer(9, { sort: "year_desc", total_matches: 9, criteria: [{ key: "sort", label: "Newest first" }] }));
    renderApp("en");
    await search("newest hybrid");

    expect(reply()).toHaveTextContent("Found 9 matching live cars. Sorted newest first.");
    expect(reply()).not.toHaveTextContent("price");
    expect(heading()).toHaveTextContent("9 live cars match, newest first");
    expect(screen.getByText("Newest")).toBeInTheDocument();
    expect(screen.queryByText("Top match")).not.toBeInTheDocument();
  });

  it("a family car whose seats were not enforced shows no seat chip", async () => {
    answerRequests(answer(4, { family: true, total_matches: 4 }));
    renderApp("en");
    await search("family car");

    expect(reply()).toHaveTextContent("Found 4 matching family cars.");
    expect(document.querySelector('li[data-filter="min_seats"]')).toBeNull();
  });
});

describe("065S: a notice shows once beside the conversation", () => {
  it("on a wide screen only the conversation's reply carries it", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    answerRequests(answer(3, { notices: ["Sunroofs are not listed for every car."] }));
    renderApp("en");
    await search("sunroof");

    expect(screen.getAllByText("Sunroofs are not listed for every car.")).toHaveLength(1);
    expect(reply()).toHaveTextContent("Sunroofs are not listed for every car.");
  });

  it("on a narrow screen the results keep it", async () => {
    answerRequests(answer(3, { notices: ["Sunroofs are not listed for every car."] }));
    renderApp("en");
    await search("sunroof");

    expect(screen.getAllByText("Sunroofs are not listed for every car.")).toHaveLength(2);
  });
});
