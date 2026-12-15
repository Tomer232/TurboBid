import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnouncementsProvider } from "@/components/announcements/AnnouncementsProvider";
import { AUDI, createHarness, published, recentBody, type Harness } from "@/components/announcements/testkit";
import type { UserOut } from "@/lib/api/types";
import { control } from "@/lib/live/testkit";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SiteHeader } from "./SiteHeader";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/en",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const BUYER: UserOut = { id: "user-a", display_name: "Dana", locale: "en" };

let harness: Harness;

beforeEach(() => {
  harness = createHarness();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/listing/live/publications")) return jsonResponse(200, recentBody([published(AUDI)]));
    if (url.startsWith("/api/listing/users/me/notifications")) {
      return jsonResponse(200, { items: [], page: 1, page_size: 1, total: 2, unread_count: 2 });
    }
    throw new Error(`unexpected request ${url}`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderHeader(locale: "en" | "he", user: UserOut | null) {
  return renderInApp(
    <AnnouncementsProvider feed={harness.feed} visibility={harness.tab}>
      <SiteHeader />
    </AnnouncementsProvider>,
    { locale, user },
  );
}

async function streamReady(): Promise<void> {
  await act(async () => {
    harness.source().send("ready", control("100"));
  });
}

describe("the header's one bell (056H NEW-3, 065L)", () => {
  it.each([
    ["en", "Notifications, 1 car just listed"],
    ["he", "התראות, רכב אחד עלה למכירה"],
  ] as const)("in /%s a guest's icon-only bell names the recent car's count", async (locale, name) => {
    renderHeader(locale, null);
    await streamReady();
    const header = screen.getByRole("banner");
    const bell = await within(header).findByRole("button", { name });
    expect(bell).not.toHaveTextContent(locale === "en" ? "Just listed" : "עלה למכירה");
    expect(bell.querySelector("[data-unread]")).toHaveAttribute("data-unread", "1");
  });

  it("a guest's bell opens the Just listed list under the Notifications heading", async () => {
    renderHeader("en", null);
    await streamReady();
    act(() => within(screen.getByRole("banner")).getByRole("button", { name: /^Notifications/ }).click());
    const popup = await screen.findByRole("dialog");
    expect(within(popup).getByRole("heading", { level: 2, name: "Notifications" })).toBeInTheDocument();
    expect(within(popup).getByRole("heading", { level: 3, name: "Just listed" })).toBeInTheDocument();
    expect(within(popup).getByRole("radio", { name: "All new listings" })).toBeChecked();
    expect(within(popup).getByRole("button", { name: "Close notifications" })).toBeInTheDocument();
  });

  it("signed in, one bell holds the unread notifications and the cars just listed", async () => {
    renderHeader("en", BUYER);
    await streamReady();
    const header = screen.getByRole("banner");
    const bell = await within(header).findByRole("button", { name: "2 unread notifications, 1 car just listed" });
    expect(within(header).getAllByRole("button", { name: /notifications/i })).toHaveLength(1);
    expect(bell.querySelector("[data-unread]")).toHaveAttribute("data-unread", "3");

    act(() => bell.click());
    const popup = await screen.findByRole("dialog");
    expect(within(popup).getByRole("heading", { level: 2, name: "Notifications" })).toBeInTheDocument();
    expect(within(popup).getByRole("heading", { level: 3, name: "Just listed" })).toBeInTheDocument();
  });

  it("without the provider a guest has no bell and opens no stream", () => {
    renderInApp(<SiteHeader />, { user: null });
    expect(screen.queryByRole("button", { name: /^Notifications/ })).toBeNull();
    expect(harness.sources).toHaveLength(0);
  });
});

describe("Buy and Sell at the header's centre (065L)", () => {
  it("from 768px the row is three columns, the outer two of equal share", () => {
    renderHeader("he", null);
    const row = screen.getByRole("banner").firstElementChild as HTMLElement;
    expect(row).toHaveClass("md:grid", "md:grid-cols-[1fr_auto_1fr]");
    const [wordmark, nav, controls] = [...row.children] as HTMLElement[];
    expect(wordmark).toHaveClass("justify-self-start");
    expect(within(nav).getByRole("navigation")).toBeInTheDocument();
    expect(controls).toHaveClass("justify-self-end");
  });
});

// Tailwind's spacing step is 4px: min-h-19 is 76px and min-h-14 is 56px.
describe("the header's size and targets (spec 061H G-2, U7.1b)", () => {
  it("is a 76px row on a 1px ink rule, and a 56px row under 768px", () => {
    renderHeader("en", null);
    const header = screen.getByRole("banner");
    const row = header.firstElementChild as HTMLElement;
    expect(header).toHaveClass("border-b", "border-ink", "md:sticky");
    expect(row).toHaveClass("min-h-19", "max-md:min-h-14");
  });

  it.each([
    ["en", null],
    ["he", null],
    ["en", BUYER],
    ["he", BUYER],
  ] as const)("in /%s gives every control a 44px tap (signed in: %o)", async (locale, user) => {
    renderHeader(locale, user);
    await streamReady();
    const header = screen.getByRole("banner");
    await within(header).findByRole("link", { name: "TurboBid" });
    const controls = [...header.querySelectorAll<HTMLElement>("a, button")];
    expect(controls.length).toBeGreaterThan(4);
    for (const control of controls) {
      const grows = control.classList.contains("touch-target") && control.classList.contains("relative");
      const tall = control.classList.contains("min-h-11") && control.classList.contains("min-w-11");
      expect(grows || tall, control.outerHTML.slice(0, 120)).toBe(true);
    }
  });
});
