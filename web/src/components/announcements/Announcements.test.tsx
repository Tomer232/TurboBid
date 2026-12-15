import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control } from "@/lib/live/testkit";
import { tabWatch } from "@/lib/watch/testkit";
import { useHoldNewListings, useSuppressNewListing, useUnsavedChanges } from "./AnnouncementsProvider";
import { FOCUS_RETURN_LIMIT_MS } from "./useProtectedActivity";
import {
  AUDI,
  KIA,
  MAZDA,
  SKODA,
  advance,
  createHarness,
  published,
  recentBody,
  renderAnnouncements,
  sendLive,
  streamReady,
  stubRecentPublications,
  type Harness,
} from "./testkit";

let harness: Harness;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-16T09:30:00Z") });
  harness = createHarness();
});

afterEach(() => {
  vi.useRealTimers();
});

function banner(): HTMLElement | null {
  return screen.queryByRole("complementary", { name: "New listing" });
}

function spoken(): string {
  return screen.getByRole("status").textContent ?? "";
}

async function openJustListed(): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    await vi.advanceTimersByTimeAsync(0);
  });
  return screen.getByRole("dialog");
}

describe("new-listing banner (056H)", () => {
  it("H1, H3: a new tab shows no historical banner, then announces a fresh publication once", async () => {
    const fetchMock = stubRecentPublications(recentBody([published(MAZDA)]));
    renderAnnouncements(harness);
    await streamReady(harness);
    expect(banner()).toBeNull();
    expect(spoken()).toBe("");

    await sendLive(harness, published(AUDI));
    const panel = banner();
    expect(panel).not.toBeNull();
    expect(within(panel!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    expect(within(panel!).getByText("₪150,000")).toBeInTheDocument();
    const view = within(panel!).getByRole("link", { name: "View Audi Q3 · 2024" });
    expect(view).toHaveAttribute("href", `/en/listings/${AUDI}`);
    expect(spoken()).toBe("Just listed: Audi Q3 · 2024");
    // No focus moved to it: the page keeps what it had.
    expect(document.activeElement).toBe(document.body);

    // NEW-4: only public reads, never an account write.
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).toMatch(/^\/api\/listing\/live\/publications/);
      expect(init?.method ?? "GET").toBe("GET");
    }
  });

  it("H2: a repeated live event or replay of the same listing never announces again", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness);
    const audi = published(AUDI);
    await sendLive(harness, audi);
    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));
    expect(banner()).toBeNull();
    await sendLive(harness, { ...audi, cursor: "999", revision: 2 });
    expect(banner()).toBeNull();
  });

  it("NEW-2: stays 8 s, and pauses while pointed at", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    await advance(7_000);
    expect(banner()).not.toBeNull();
    fireEvent.pointerEnter(banner()!);
    await advance(20_000);
    expect(banner()).not.toBeNull();
    fireEvent.pointerLeave(banner()!);
    await advance(999);
    expect(banner()).not.toBeNull();
    await advance(2);
    expect(banner()).toBeNull();
    // The car stays under Just listed.
    const list = await openJustListed();
    expect(within(list).getByRole("link", { name: "View Audi Q3 · 2024" })).toBeInTheDocument();
  });

  it("NEW-2: three publications in 5 s become one count, with all three in the list", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    await advance(1_000);
    await sendLive(harness, published(MAZDA));
    await advance(1_000);
    await sendLive(harness, published(SKODA));
    expect(within(banner()!).getByText("3 new listings")).toBeInTheDocument();
    expect(spoken()).toBe("Just listed: Audi Q3 · 2024");
    await advance(5_000);
    expect(spoken()).toBe("3 new listings. Open Notifications to see them.");

    await act(async () => {
      fireEvent.click(within(banner()!).getByRole("button", { name: "Show all" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    const list = screen.getByRole("list", { name: /still live/ });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  });

  it("NEW-2: waits while someone types, then restores one summary", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness, { children: <input aria-label="Your question" /> });
    await streamReady(harness);
    const field = screen.getByRole("textbox", { name: "Your question" });
    await act(async () => {
      field.focus();
    });
    await sendLive(harness, published(AUDI));
    await sendLive(harness, published(MAZDA));
    expect(banner()).toBeNull();
    await act(async () => {
      field.blur();
    });
    await advance(0);
    expect(within(banner()!).getByText("New since you last looked")).toBeInTheDocument();
    expect(within(banner()!).getByText("2 new listings")).toBeInTheDocument();
  });

  it("NEW-2: Tab from one field to the next shows nothing in the moment between them", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness, {
      children: (
        <>
          <input aria-label="Your question" />
          <input aria-label="Your phone" />
          <button type="button">Send</button>
        </>
      ),
    });
    await streamReady(harness);
    const question = screen.getByRole("textbox", { name: "Your question" });
    await act(async () => {
      question.focus();
    });
    await sendLive(harness, published(AUDI));
    await act(async () => {
      question.blur();
    });
    expect(banner()).toBeNull();
    await act(async () => {
      screen.getByRole("textbox", { name: "Your phone" }).focus();
    });
    await advance(0);
    expect(banner()).toBeNull();
    expect(spoken()).toBe("");

    await act(async () => {
      screen.getByRole("button", { name: "Send" }).focus();
    });
    await advance(0);
    expect(within(banner()!).getByText("New since you last looked")).toBeInTheDocument();
  });

  it("NEW-2: a closing dialog that hands focus back to a field shows nothing in between", async () => {
    stubRecentPublications(recentBody([]));
    function BidPanel({ note }: { note: string }) {
      return (
        <>
          <input aria-label="Your bid" />
          <button type="button">Bid</button>
          <p>{note}</p>
        </>
      );
    }
    const view = renderAnnouncements(harness, { children: <BidPanel note="confirming" /> });
    await streamReady(harness);
    const dialog = document.createElement("div");
    dialog.setAttribute("data-slot", "dialog-content");
    const confirm = document.createElement("button");
    dialog.append(confirm);
    await act(async () => {
      document.body.append(dialog);
      confirm.focus();
      await vi.advanceTimersByTimeAsync(0);
    });
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();

    // Like Radix: the dialog leaves with focus inside it, the page renders, and focus comes back
    // to the amount a few milliseconds later.
    await act(async () => {
      dialog.remove();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.activeElement).toBe(document.body);
    view.rerender({ children: <BidPanel note="sent" /> });
    await advance(8);
    expect(banner()).toBeNull();
    await act(async () => {
      screen.getByRole("textbox", { name: "Your bid" }).focus();
    });
    await advance(FOCUS_RETURN_LIMIT_MS);
    expect(banner()).toBeNull();
    expect(spoken()).toBe("");

    await act(async () => {
      screen.getByRole("button", { name: "Bid" }).focus();
    });
    await advance(0);
    expect(within(banner()!).getByText("New since you last looked")).toBeInTheDocument();
    expect(screen.getAllByRole("complementary", { name: "New listing" })).toHaveLength(1);
  });

  it("NEW-2: a closing dialog that returns focus nowhere holds banners only briefly", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness);
    const dialog = document.createElement("div");
    dialog.setAttribute("data-slot", "dialog-content");
    const confirm = document.createElement("button");
    dialog.append(confirm);
    await act(async () => {
      document.body.append(dialog);
      confirm.focus();
      await vi.advanceTimersByTimeAsync(0);
    });
    await sendLive(harness, published(AUDI));
    await act(async () => {
      dialog.remove();
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(FOCUS_RETURN_LIMIT_MS - 1);
    expect(banner()).toBeNull();
    await advance(1);
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
  });

  it("NEW-2: waits while a confirmation dialog is open and while a flow holds banners", async () => {
    stubRecentPublications(recentBody([]));
    function Upload({ busy }: { busy: boolean }) {
      useHoldNewListings(busy);
      return null;
    }
    const view = renderAnnouncements(harness, { children: <Upload busy /> });
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();

    const dialog = document.createElement("div");
    dialog.setAttribute("data-slot", "dialog-content");
    await act(async () => {
      document.body.append(dialog);
      await vi.advanceTimersByTimeAsync(0);
    });
    view.rerender({ children: <Upload busy={false} /> });
    expect(banner()).toBeNull();
    await act(async () => {
      dialog.remove();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
  });

  it("the seller's own listing raises no public banner on their success screen", async () => {
    stubRecentPublications(recentBody([]));
    function SuccessScreen() {
      useSuppressNewListing(AUDI);
      return null;
    }
    renderAnnouncements(harness, { children: <SuccessScreen /> });
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();
    await sendLive(harness, published(MAZDA));
    expect(within(banner()!).getByText("Mazda MX-5 · 2024")).toBeInTheDocument();
  });

  it("View offers to stay when a flow has unsaved typing, and navigates nowhere on Stay", async () => {
    stubRecentPublications(recentBody([]));
    function Draft() {
      useUnsavedChanges(true);
      return null;
    }
    renderAnnouncements(harness, { children: <Draft /> });
    await streamReady(harness);
    await sendLive(harness, published(AUDI));
    fireEvent.click(within(banner()!).getByRole("link", { name: "View Audi Q3 · 2024" }));
    const choice = within(banner()!).getByRole("group", { name: "Leave this page?" });
    expect(within(choice).getByText("What you typed here hasn't been saved.")).toBeInTheDocument();
    fireEvent.click(within(choice).getByRole("button", { name: "Stay here" }));
    expect(within(banner()!).getByRole("link", { name: "View Audi Q3 · 2024" })).toBeInTheDocument();
  });

  it("Mute keeps the list and silences banners", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness);
    const list = await openJustListed();
    fireEvent.click(within(list).getByRole("radio", { name: "Mute" }));
    expect(within(list).getByRole("radio", { name: "Mute" })).toBeChecked();
    expect(within(list).getByRole("radio", { name: "Matches only" })).not.toBeChecked();
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();
    expect(within(list).getByRole("link", { name: "View Audi Q3 · 2024" })).toBeInTheDocument();
  });

  it("Matches only uses I's watch and warns about listings it cannot check", async () => {
    stubRecentPublications(recentBody([]));
    renderAnnouncements(harness, { watch: tabWatch({ make_code: ["mazda"] }) });
    await streamReady(harness);
    const list = await openJustListed();
    fireEvent.click(within(list).getByRole("radio", { name: "Matches only" }));
    fireEvent.click(within(list).getByRole("button", { name: "Close notifications" }));
    await sendLive(harness, published(AUDI));
    expect(banner()).toBeNull();
    await sendLive(harness, published(KIA, { match: { version: 2 } }));
    expect(banner()).toBeNull();
    await sendLive(harness, published(MAZDA, { match: { ...published(MAZDA).match, make_code: "mazda" } }));
    expect(within(banner()!).getByText(/Mazda MX-5/)).toBeInTheDocument();
    const reopened = await openJustListed();
    expect(within(reopened).getByText(/can't be checked against your watch/)).toBeInTheDocument();
  });
});

describe("recovery (NEW-3)", () => {
  it("polls every 5 s from the cursor while the stream is down, and never duplicates", async () => {
    const audi = published(AUDI);
    const fetchMock = stubRecentPublications(recentBody([]), recentBody([audi], { cursor: "77" }), recentBody([]));
    renderAnnouncements(harness);
    await streamReady(harness, "60");
    await act(async () => {
      harness.source().fail(0);
    });
    await advance(5_000);
    const [pollUrl] = fetchMock.mock.calls[1];
    expect(String(pollUrl)).toMatch(/since=/);
    expect(String(pollUrl)).toContain("limit=50");
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));

    // The stream comes back and replays the same publication: still one announcement.
    await act(async () => {
      harness.source().send("listing.live", audi);
      harness.source().send("ready", control("78"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();
    const calls = fetchMock.mock.calls.length;
    await advance(15_000);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("a reset summarises only what was missed", async () => {
    stubRecentPublications(recentBody([published(MAZDA)]), recentBody([published(AUDI), published(MAZDA)]));
    renderAnnouncements(harness);
    await streamReady(harness);
    await act(async () => {
      harness.source().send("reset", control("5"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(banner()!).getByText("New since you last looked")).toBeInTheDocument();
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
  });

  it("H2: dismissals and seen cars survive a navigation that remounts the shell, in another locale", async () => {
    const mazda = published(MAZDA);
    stubRecentPublications(recentBody([mazda]));
    const first = renderAnnouncements(harness);
    await streamReady(harness);
    const list = await openJustListed();
    fireEvent.click(within(list).getByRole("button", { name: "Remove Mazda MX-5 · 2024 from this list" }));
    first.unmount();

    const audi = published(AUDI);
    stubRecentPublications(recentBody([audi, mazda]));
    renderAnnouncements(harness, { locale: "he" });
    await advance(0);
    // The feed was still open, so the new subscriber starts at once.
    const panel = screen.getByRole("complementary", { name: "מודעה חדשה" });
    expect(within(panel).getByText("חדש מאז שהסתכלת")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "לצפייה ב־אאודי Q3 · 2024" })).toHaveAttribute(
      "href",
      `/he/listings/${AUDI}`,
    );
    fireEvent.click(screen.getByRole("button", { name: /^התראות/ }));
    await advance(0);
    expect(screen.queryByText("מאזדה MX-5 · 2024")).toBeNull();
  });

  it("an account change resets the banner mode and returns closed cars", async () => {
    const mazda = published(MAZDA);
    stubRecentPublications(recentBody([mazda]));
    const view = renderAnnouncements(harness, { user: { id: "u-1", display_name: "Noa", locale: "en" } });
    await streamReady(harness);
    const list = await openJustListed();
    fireEvent.click(within(list).getByRole("radio", { name: "Mute" }));
    fireEvent.click(within(list).getByRole("button", { name: "Remove Mazda MX-5 · 2024 from this list" }));

    view.rerender({ user: { id: "u-2", display_name: "Dan", locale: "en" } });
    await advance(0);
    const after = screen.getByRole("dialog");
    expect(within(after).getByRole("radio", { name: "All new listings" })).toBeChecked();
    expect(within(after).getByRole("link", { name: "View Mazda MX-5 · 2024" })).toBeInTheDocument();
  });
});
