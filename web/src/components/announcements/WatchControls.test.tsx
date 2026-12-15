import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FindOut, UserOut } from "@/lib/api/types";
import EXAMPLES from "@/lib/watch/find-watch-examples.fixture.json";
import { tabWatch } from "@/lib/watch/testkit";
import { AUDI, MAZDA, advance, createHarness, published, recentBody, renderAnnouncements, sendLive, streamReady, type Harness } from "./testkit";
import { WatchControls } from "./WatchControls";
import { WatchThisSearch } from "./WatchThisSearch";

/** 056I MATCH-1–4, I5: the one optional question in the Just listed menu, Watch this search,
 * and how a watch follows one person through the tab. The API is stubbed at fetch, so every
 * request the browser would send is seen; the answers are the API's own at 92dba26. */

const examples = EXAMPLES as unknown as Record<string, FindOut>;
const NOA: UserOut = { id: "u-1", display_name: "Noa", locale: "en" };
const DAN: UserOut = { id: "u-2", display_name: "Dan", locale: "en" };
const WORDS = "Audi SUV from 2024 up to ₪150,000";
const MAZDA_FACTS = { ...published(MAZDA).match, make_code: "mazda", body_type: "convertible" };

let harness: Harness;

/** Answers for `POST /listings/find`, in turn; each is a body or a status with headers. */
type FindAnswer = FindOut | { status: number; headers?: Record<string, string>; body?: object } | "offline" | Promise<FindOut>;

interface Api {
  finds: object[];
  answer(...answers: FindAnswer[]): void;
}

/** Recent publications are always empty; every other request fails the test. */
function stubApi(): Api {
  const queue: FindAnswer[] = [];
  const api: Api = { finds: [], answer: (...answers) => queue.push(...answers) };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/listing/live/publications")) return Response.json(recentBody([]));
    if (url !== "/api/listing/listings/find" || init?.method !== "POST") throw new Error(`unexpected request ${url}`);
    api.finds.push(JSON.parse(String(init.body)));
    const next = await queue.shift();
    if (next === undefined) throw new Error("no answer queued");
    if (next === "offline") throw new TypeError("Failed to fetch");
    if ("status" in next && typeof next.status === "number") {
      return Response.json(next.body ?? { code: "unknown", request_id: null }, { status: next.status, headers: next.headers });
    }
    return Response.json(next);
  });
  return api;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-16T09:30:00Z") });
  harness = createHarness();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

function controls(): HTMLElement {
  return screen.getByRole("region", { name: /^(Matches only|רק התאמות)$/ });
}

function banner(): HTMLElement | null {
  return screen.queryByRole("complementary", { name: /New listing|New since you last looked/ });
}

async function click(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(within(controls()).getByRole("button", { name }));
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function askFor(words: string, open = "Choose what to watch"): Promise<void> {
  await click(open);
  const field = within(controls()).getByRole("textbox", { name: "What are you looking for?" });
  fireEvent.change(field, { target: { value: words } });
  await click("Watch these cars");
}

function chips(): string[] {
  return within(controls())
    .queryAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

/** The banner mode the Just listed menu shows. */
async function checkedMode(): Promise<string> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^(Notifications|התראות)/ }));
    await vi.advanceTimersByTimeAsync(0);
  });
  const list = screen.getByRole("dialog");
  const checked = within(list).getAllByRole("radio").find((radio) => (radio as HTMLInputElement).checked);
  fireEvent.keyDown(list, { key: "Escape" });
  await advance(0);
  return checked?.getAttribute("value") ?? "";
}

async function render(options: Parameters<typeof renderAnnouncements>[1] = {}) {
  const view = renderAnnouncements(harness, { children: <WatchControls />, ...options });
  await streamReady(harness);
  return view;
}

describe("the one question (MATCH-1, Q-11/12)", () => {
  it("asks once, shows it is checking at once, and changes nothing until the chips are confirmed", async () => {
    const api = stubApi();
    const answer = deferred<FindOut>();
    api.answer(answer.promise);
    await render();
    await askFor(WORDS);

    expect(within(controls()).getByText("Checking what to watch…")).toBeInTheDocument();
    expect(api.finds).toEqual([{ text: WORDS, purpose: "watch" }]);
    await act(async () => {
      answer.resolve(examples.ready_en_audi_suv_2024_cap);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(chips()).toEqual(["SUV", "Audi", "from 2024", "up to ₪150,000"]);
    expect(await checkedMode()).toBe("all");

    await click("Turn on Matches only");
    expect(within(controls()).getByText("Watching during this visit")).toBeInTheDocument();
    expect(within(controls()).getByText("Matches only is on.")).toBeInTheDocument();
    expect(await checkedMode()).toBe("matches");
  });

  it("then raises banners only for cars that meet every condition, with no further request", async () => {
    const api = stubApi();
    api.answer(examples.ready_en_audi_suv_2024_cap);
    await render();
    await askFor(WORDS);
    await click("Turn on Matches only");

    await sendLive(harness, published(MAZDA, { match: MAZDA_FACTS }));
    expect(banner()).toBeNull();
    await sendLive(harness, published(AUDI, { opening_price: 150_001 }));
    expect(banner()).toBeNull();
    await sendLive(harness, published("77777777-7777-4777-8777-777777777777", { opening_price: 150_000 }));
    expect(banner()).not.toBeNull();
    expect(api.finds).toHaveLength(1);
  });

  it("asks in Hebrew with Hebrew chips, whatever language the words were in", async () => {
    stubApi().answer(examples.ready_he_audi_suv_2024_under);
    await render({ locale: "he" });
    await click("בחירת רכבים למעקב");
    const field = within(controls()).getByRole("textbox", { name: "איזה רכב מחפשים?" });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "אאודי פנאי שטח משנת 2024 מתחת ל-150 אלף" } });
    await click("מעקב אחרי הרכבים האלה");
    expect(chips()).toEqual(["רכב פנאי-שטח", "אאודי", "משנת 2024", "עד 149,999 ₪"]);
  });

  it("Cancel while checking drops the answer when it comes", async () => {
    const api = stubApi();
    const answer = deferred<FindOut>();
    api.answer(answer.promise);
    await render();
    await askFor(WORDS);
    await click("Cancel");
    await act(async () => {
      answer.resolve(examples.ready_en_audi_suv_2024_cap);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(chips()).toEqual([]);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    expect(await checkedMode()).toBe("all");
  });

  it("sends nothing for empty words and says what is missing", async () => {
    const api = stubApi();
    await render();
    await askFor("   ");
    expect(within(controls()).getByRole("alert")).toHaveTextContent(/./);
    expect(api.finds).toEqual([]);
  });

  it("Cancel at the preview keeps the previous watch and mode", async () => {
    stubApi().answer(examples.ready_en_models_and_fuels);
    await render({ watch: tabWatch({ make_code: ["audi"] }) });
    await askFor("Toyota or Kia Corolla Niro", "Edit");
    await click("Cancel");
    expect(chips()).toEqual(["en:make_code"]);
    expect(await checkedMode()).toBe("matches");
  });

  it("Clear forgets the watch and falls back to All", async () => {
    stubApi();
    await render({ watch: tabWatch({ make_code: ["audi"] }) });
    await click("Clear watch");
    expect(within(controls()).getByText("Watch cleared. Banners show all new listings.")).toBeInTheDocument();
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    expect(await checkedMode()).toBe("all");
  });
});

describe("from Just listed → Matches only (MATCH-1)", () => {
  async function openMenu(): Promise<HTMLElement> {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
      await vi.advanceTimersByTimeAsync(0);
    });
    return screen.getByRole("dialog");
  }

  function radio(menu: HTMLElement, name: string): HTMLInputElement {
    return within(menu).getByRole("radio", { name }) as HTMLInputElement;
  }

  async function pick(menu: HTMLElement, name: string): Promise<void> {
    await act(async () => {
      fireEvent.click(radio(menu, name));
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function press(menu: HTMLElement, name: string): Promise<void> {
    await act(async () => {
      fireEvent.click(within(menu).getByRole("button", { name }));
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("before the first watch, picking it asks the one question and keeps All until Confirm", async () => {
    const api = stubApi();
    api.answer(examples.ready_en_audi_suv_2024_cap);
    renderAnnouncements(harness);
    await streamReady(harness);
    const menu = await openMenu();
    expect(radio(menu, "Matches only")).toBeEnabled();

    await pick(menu, "Matches only");
    const field = within(menu).getByRole("textbox", { name: "What are you looking for?" });
    // Picking a mode moves no focus (WCAG 3.2.2); the field is next in the tab order.
    expect(field).not.toHaveFocus();
    expect(radio(menu, "All new listings")).toBeChecked();
    expect(api.finds).toEqual([]);

    fireEvent.change(field, { target: { value: WORDS } });
    await press(menu, "Watch these cars");
    expect(api.finds).toEqual([{ text: WORDS, purpose: "watch" }]);
    expect(radio(menu, "All new listings")).toBeChecked();
    await press(menu, "Turn on Matches only");
    expect(radio(menu, "Matches only")).toBeChecked();
    expect(within(menu).getByText("Matches only is on.")).toBeInTheDocument();
  });

  it("Cancel, or another mode, closes the question and keeps the previous mode", async () => {
    const api = stubApi();
    renderAnnouncements(harness);
    await streamReady(harness);
    const menu = await openMenu();
    await pick(menu, "Mute");
    await pick(menu, "Matches only");
    await press(menu, "Cancel");
    expect(within(menu).queryByRole("textbox")).toBeNull();
    expect(radio(menu, "Mute")).toBeChecked();

    await pick(menu, "Matches only");
    await pick(menu, "All new listings");
    expect(within(menu).queryByRole("textbox")).toBeNull();
    expect(radio(menu, "All new listings")).toBeChecked();
    expect(api.finds).toEqual([]);
  });

  it("with a watch it switches straight back from Mute, with no question and no request", async () => {
    const api = stubApi();
    renderAnnouncements(harness, { watch: tabWatch({ make_code: ["mazda"] }) });
    await streamReady(harness);
    const menu = await openMenu();
    await pick(menu, "Matches only");
    await pick(menu, "Mute");
    await act(async () => {
      fireEvent.keyDown(menu, { key: "Escape" });
      await vi.advanceTimersByTimeAsync(0);
    });
    await sendLive(harness, published(MAZDA, { match: MAZDA_FACTS }));
    expect(banner()).toBeNull();

    const reopened = await openMenu();
    await pick(reopened, "Matches only");
    expect(radio(reopened, "Matches only")).toBeChecked();
    expect(within(reopened).queryByRole("textbox")).toBeNull();
    expect(api.finds).toEqual([]);
  });
});

describe("refusals leave everything as it was (Q-14, I5)", () => {
  const refusals = Object.entries(examples).filter(([, answer]) => answer.watch?.status === "refused");
  const headings: Record<string, string> = {
    ambiguous: "That could mean more than one thing.",
    unsupported: "Part of that can't be watched, so nothing was changed.",
    unknown_make: "That make isn't one the alert knows.",
    contradictory: "No car could match all of that.",
    empty: "There's nothing to watch in that yet.",
  };

  it.each(refusals)("%s: the reason, the API's sentence, Edit and All", async (_, answer) => {
    stubApi().answer(answer);
    await render({ watch: tabWatch({ make_code: ["audi"] }) });
    await askFor("words that cannot be a watch", "Edit");
    const alert = within(controls()).getByRole("alert");
    expect(alert).toHaveTextContent(headings[answer.watch!.reason!]);
    expect(within(alert).getByText(answer.watch!.message!)).toHaveAttribute("lang", answer.language);
    expect(alert).toHaveTextContent("Your banners stay as they were.");

    await click("Edit");
    expect(within(controls()).getByRole("textbox")).toHaveValue("words that cannot be a watch");
    await click("Cancel");
    expect(chips()).toEqual(["en:make_code"]);
    expect(await checkedMode()).toBe("matches");
  });

  it("Show all new listings switches the banners to All", async () => {
    stubApi().answer(examples.refused_unsupported_en);
    await render({ watch: tabWatch({ make_code: ["audi"] }) });
    await askFor("Audi under 80,000 km, reliable", "Edit");
    await click("Show all new listings");
    expect(await checkedMode()).toBe("all");
  });

  it("a selling request is refused, and the sell chat is never opened", async () => {
    stubApi().answer(examples.refused_sell_en);
    await render();
    await askFor("I want to sell my Mazda");
    expect(within(controls()).getByRole("alert")).toHaveTextContent("To sell a car of your own, choose Sell.");
    expect(within(controls()).getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});

describe("failures leave everything as it was (I5)", () => {
  const ready = examples.ready_en_audi_suv_2024_cap;
  const failures: [string, FindAnswer, string][] = [
    ["a 429 with Retry-After", { status: 429, headers: { "Retry-After": "120" }, body: { status: 429, code: "rate_limited", request_id: null } }, "Try again in 2 minutes."],
    ["a 429 without it", { status: 429, body: { status: 429, code: "rate_limited", request_id: null } }, "You have searched many times in the last hour. Try again later."],
    ["a 503", { status: 503, body: { status: 503, code: "find_unavailable", request_id: null } }, "Checking what to watch is unavailable right now."],
    ["no network", "offline", "Could not reach TurboBid."],
    ["a 500", { status: 500, body: { status: 500, code: "internal_error", request_id: null } }, "That couldn't be checked. Try again."],
    ["a ready watch with a condition this client cannot check", { ...ready, watch: { ...ready.watch!, criteria: { ...ready.watch!.criteria!, max_mileage_km: 1 } } } as FindOut, "That couldn't be checked."],
  ];

  it.each(failures)("%s", async (_, failure, message) => {
    const api = stubApi();
    api.answer(failure, ready);
    await render({ watch: tabWatch({ make_code: ["mazda"] }) });
    await askFor(WORDS, "Edit");
    const alert = within(controls()).getByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent("Your banners stay as they were.");
    expect(await checkedMode()).toBe("matches");

    await click("Try again");
    expect(api.finds).toEqual([{ text: WORDS, purpose: "watch" }, { text: WORDS, purpose: "watch" }]);
    expect(chips()).toEqual(["SUV", "Audi", "from 2024", "up to ₪150,000"]);
  });
});

describe("Watch this search (MATCH-2)", () => {
  it("previews the search's own chips and turns on the watch without another request", async () => {
    const api = stubApi();
    renderAnnouncements(harness, { children: <WatchThisSearch watch={examples.ready_en_exclusions.watch} /> });
    await streamReady(harness);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Watch this search" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      examples.ready_en_exclusions.watch!.chips!.en.map((chip) => chip.label),
    );
    expect(await checkedMode()).toBe("all");
    fireEvent.click(screen.getByRole("button", { name: "Turn on Matches only" }));
    await advance(0);
    expect(screen.getByText("Matches only is on.")).toBeInTheDocument();
    expect(await checkedMode()).toBe("matches");
    expect(api.finds).toEqual([]);
  });

  it("is not offered for a search that cannot be a watch", async () => {
    stubApi();
    renderAnnouncements(harness, { children: <WatchThisSearch watch={examples.refused_unsupported_en.watch} /> });
    await streamReady(harness);
    expect(screen.queryByRole("button", { name: "Watch this search" })).toBeNull();
  });
});

describe("one person, one tab (I5, ADR 015)", () => {
  async function watchAsGuest() {
    stubApi().answer(examples.ready_en_audi_suv_2024_cap);
    const view = await render({ user: null });
    await askFor(WORDS);
    await click("Turn on Matches only");
    return view;
  }

  it("a guest who signs in keeps the watch", async () => {
    const view = await watchAsGuest();
    view.rerender({ user: NOA });
    await advance(0);
    expect(chips()).toEqual(["SUV", "Audi", "from 2024", "up to ₪150,000"]);
    expect(await checkedMode()).toBe("matches");
  });

  it("signing out or switching account drops it", async () => {
    const view = await watchAsGuest();
    view.rerender({ user: NOA });
    await advance(0);
    view.rerender({ user: DAN });
    await advance(0);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    expect(await checkedMode()).toBe("all");

    stubApi().answer(examples.ready_en_exclusions);
    await askFor("SUV automatic 7 seats, no Mercedes, no diesel");
    await click("Turn on Matches only");
    view.rerender({ user: null });
    await advance(0);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    expect(await checkedMode()).toBe("all");
  });

  it("an answer that arrives after an account switch is dropped with the words", async () => {
    const api = stubApi();
    const answer = deferred<FindOut>();
    api.answer(answer.promise);
    const view = await render({ user: NOA });
    await askFor(WORDS);
    view.rerender({ user: DAN });
    await advance(0);
    await act(async () => {
      answer.resolve(examples.ready_en_audi_suv_2024_cap);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(chips()).toEqual([]);
    expect(within(controls()).queryByRole("textbox")).toBeNull();
    expect(await checkedMode()).toBe("all");
  });

  it("a locale change keeps the watch and shows its chips in the new language", async () => {
    const view = await watchAsGuest();
    view.unmount();
    renderAnnouncements(harness, { user: null, locale: "he", children: <WatchControls /> });
    await advance(0);
    expect(chips()).toEqual(["רכב פנאי-שטח", "אאודי", "משנת 2024", "עד 150,000 ₪"]);
    expect(await checkedMode()).toBe("matches");
  });

  it("after a remount the watch waits for the session check, and returns only to its owner", async () => {
    stubApi().answer(examples.ready_en_audi_suv_2024_cap);
    const first = await render({ user: NOA });
    await askFor(WORDS);
    await click("Turn on Matches only");
    first.unmount();

    const unknown = renderAnnouncements(harness, { user: undefined, children: <WatchControls /> });
    await advance(0);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    unknown.rerender({ user: NOA });
    await advance(0);
    expect(chips()).toEqual(["SUV", "Audi", "from 2024", "up to ₪150,000"]);
    unknown.unmount();

    const other = renderAnnouncements(harness, { user: undefined, children: <WatchControls /> });
    await advance(0);
    other.rerender({ user: DAN });
    await advance(0);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
    expect(harness.tabChoices.saved()?.watch ?? null).toBeNull();
  });

  it("a full reload starts without a watch", async () => {
    const view = await watchAsGuest();
    view.unmount();
    harness = { ...harness, tabChoices: createHarness().tabChoices };
    renderAnnouncements(harness, { user: null, children: <WatchControls /> });
    await advance(0);
    expect(within(controls()).getByRole("button", { name: "Choose what to watch" })).toBeInTheDocument();
  });

  it("keeps no words anywhere: not in tab storage, not in the page's choices", async () => {
    await watchAsGuest();
    const everywhere = JSON.stringify({ storage: { ...sessionStorage }, choices: harness.tabChoices.saved() });
    expect(everywhere).not.toContain("Audi SUV");
    expect(harness.tabChoices.saved()?.watch?.criteria).toEqual(examples.ready_en_audi_suv_2024_cap.watch!.criteria);
    expect(Object.keys(sessionStorage).join()).not.toMatch(/watch/i);
    await click("Edit");
    expect(within(controls()).getByRole("textbox")).toHaveValue("");
  });
});
