import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control } from "@/lib/live/testkit";
import type { UserOut } from "@/lib/api/types";
import { STORAGE_KEY } from "./announcement-state";
import {
  AUDI,
  MAZDA,
  advance,
  createHarness,
  published,
  renderAnnouncements,
  sendLive,
  servePublications,
  streamReady,
  type Harness,
} from "./testkit";

/** ADR 015 and 056 Demo I: banner choices follow one person through the tab and no further.
 * They live in the page's memory only; tab storage keeps public progress (cursor, seen IDs). */

const NOA: UserOut = { id: "u-1", display_name: "Noa", locale: "en" };
const DAN: UserOut = { id: "u-2", display_name: "Dan", locale: "en" };

let harness: Harness;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-16T09:30:00Z") });
  harness = createHarness();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

function banner(): HTMLElement | null {
  return screen.queryByRole("complementary", { name: /New listing|New since you last looked/ });
}

async function openList(name: RegExp = /^Notifications/): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await vi.advanceTimersByTimeAsync(0);
  });
  return screen.getByRole("dialog");
}

/** Opens the list, picks Mute and closes Mazda, as the person in the tab. */
async function muteAndCloseMazda(): Promise<void> {
  const list = await openList();
  fireEvent.click(within(list).getByRole("radio", { name: "Mute" }));
  fireEvent.click(within(list).getByRole("button", { name: "Remove Mazda MX-5 · 2024 from this list" }));
}

function checkedMode(): string {
  return screen.getAllByRole("radio").find((radio) => (radio as HTMLInputElement).checked)?.getAttribute("value") ?? "";
}

/** Everything in tab storage, keys and values. */
function stored(): string {
  return Object.keys(sessionStorage)
    .map((key) => `${key}=${sessionStorage.getItem(key)}`)
    .join("\n");
}

describe("a remount of the shell in the same page", () => {
  it("the same account keeps Mute and its closed cars, in either language", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    renderAnnouncements(harness, { user: NOA, locale: "he" });
    await advance(0);
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();
    const list = await openList(/^התראות/);
    expect(checkedMode()).toBe("mute");
    expect(within(list).queryByText(/מאזדה/)).toBeNull();
    expect(stored()).not.toMatch(/u-1|mute|Noa/);
  });

  it("a guest's choices stay after the guest signs in", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: null });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    // Signing in lands in the account's language: the localized shell remounts.
    renderAnnouncements(harness, { user: { ...NOA, locale: "he" }, locale: "he" });
    await advance(0);
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();
    await openList(/^התראות/);
    expect(checkedMode()).toBe("mute");
  });

  it("another account starts on All with nothing closed", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    renderAnnouncements(harness, { user: DAN });
    await advance(0);
    await sendLive(harness, published(AUDI));
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    const list = await openList();
    expect(checkedMode()).toBe("all");
    expect(within(list).getByRole("link", { name: "View Mazda MX-5 · 2024" })).toBeInTheDocument();
  });

  it("after signing out the guest starts on All", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    renderAnnouncements(harness, { user: null });
    await advance(0);
    await openList();
    expect(checkedMode()).toBe("all");
  });

  it("shows none of the last choices while the session is unknown, then the owner's once confirmed", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    const view = renderAnnouncements(harness, { user: undefined });
    await advance(0);
    const list = await openList();
    expect(checkedMode()).toBe("all");
    expect(within(list).getByRole("link", { name: "View Mazda MX-5 · 2024" })).toBeInTheDocument();

    view.rerender({ user: NOA });
    await advance(0);
    expect(checkedMode()).toBe("mute");
    expect(within(screen.getByRole("dialog")).queryByText(/Mazda/)).toBeNull();
  });

  it("an unknown session that resolves to another account never shows the last choices", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    const view = renderAnnouncements(harness, { user: undefined });
    await advance(0);
    view.rerender({ user: DAN });
    await advance(0);
    await openList();
    expect(checkedMode()).toBe("all");
  });

  it("StrictMode's double effects keep the same person's choices and still reset for the next", async () => {
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA, strict: true });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    const view = renderAnnouncements(harness, { user: NOA, strict: true });
    await advance(0);
    await openList();
    expect(checkedMode()).toBe("mute");

    view.rerender({ user: DAN });
    await advance(0);
    expect(checkedMode()).toBe("all");
  });
});

describe("account changes without a remount", () => {
  it("a guest who signs in keeps Mute; signing out returns to All and brings closed cars back", async () => {
    servePublications([published(MAZDA)]);
    const view = renderAnnouncements(harness, { user: null });
    await streamReady(harness);
    await muteAndCloseMazda();

    view.rerender({ user: NOA });
    await advance(0);
    expect(checkedMode()).toBe("mute");

    view.rerender({ user: null });
    await advance(0);
    expect(checkedMode()).toBe("all");
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "View Mazda MX-5 · 2024" })).toBeInTheDocument();
  });

  it("a read begun for the last person raises no banner for the next, and the catch-up lists every car", async () => {
    const server = servePublications([published(MAZDA)]);
    const view = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);

    let releaseLast = () => {};
    server.gate = new Promise<void>((done) => (releaseLast = done));
    server.live.push(published(AUDI));
    await act(async () => {
      harness.source().send("reset", control("1")); // would summarise Audi as missed
      await vi.advanceTimersByTimeAsync(0);
    });
    let releaseNext = () => {};
    server.gate = new Promise<void>((done) => (releaseNext = done));
    view.rerender({ user: DAN });
    await advance(0);
    await act(async () => {
      releaseLast();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();

    await act(async () => {
      releaseNext();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();
    expect(screen.getByRole("button", { name: /^Notifications/ })).toHaveAccessibleName("Notifications, 2 cars just listed");
  });
});

describe("a full reload of the tab", () => {
  it("cannot prove whose choices they were: All, nothing closed, but seen cars are not news again", async () => {
    const server = servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    await muteAndCloseMazda();
    first.unmount();

    // A new page: new memory and a new stream, the same tab storage.
    harness = createHarness();
    server.live.push(published(AUDI));
    renderAnnouncements(harness, { user: NOA });
    await streamReady(harness);
    const summary = banner()!;
    expect(within(summary).getByText("New since you last looked")).toBeInTheDocument();
    expect(within(summary).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    expect(within(summary).queryByText(/Mazda/)).toBeNull();
    const list = await openList();
    expect(checkedMode()).toBe("all");
    expect(within(list).getByRole("link", { name: "View Mazda MX-5 · 2024" })).toBeInTheDocument();
  });

  it("an older entry that held a user ID and choices is read for its progress only and rewritten", async () => {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: "mute", seen: { [MAZDA]: Date.now() }, closed: [MAZDA], cursor: "41", account: "u-1" }),
    );
    servePublications([published(MAZDA)]);
    renderAnnouncements(harness, { user: NOA });
    await advance(0);
    expect(stored()).not.toMatch(/u-1|mute|closed|account/);
    await streamReady(harness);
    expect(banner()).toBeNull();
    await openList();
    expect(checkedMode()).toBe("all");
  });
});

describe("blocked tab storage", () => {
  it("announces and keeps choices across a remount when even reading sessionStorage throws", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    servePublications([published(MAZDA)]);
    const first = renderAnnouncements(harness, { user: null });
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    await muteAndCloseMazda();
    first.unmount();

    renderAnnouncements(harness, { user: null });
    await advance(0);
    await openList();
    expect(checkedMode()).toBe("mute");
    vi.restoreAllMocks();
  });
});
