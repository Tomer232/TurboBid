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

describe("the header's Just listed list (056H NEW-3)", () => {
  it.each([
    ["en", "Just listed, 1 car"],
    ["he", "עלה למכירה, רכב אחד"],
  ] as const)("in /%s a guest finds the recent car's count in the header", async (locale, name) => {
    renderHeader(locale, null);
    await streamReady();
    const header = screen.getByRole("banner");
    expect(await within(header).findByRole("button", { name })).toBeInTheDocument();
  });

  it("stands apart from the signed-in buyer's bell, whose unread count it leaves alone", async () => {
    renderHeader("en", BUYER);
    await streamReady();
    const header = screen.getByRole("banner");
    expect(await within(header).findByRole("button", { name: "Just listed, 1 car" })).toBeInTheDocument();
    expect(await within(header).findByRole("button", { name: "2 unread notifications" })).toBeInTheDocument();
  });

  it("without the provider the header shows no list and opens no stream", () => {
    renderInApp(<SiteHeader />, { user: null });
    expect(screen.queryByRole("button", { name: /^Just listed/ })).toBeNull();
    expect(harness.sources).toHaveLength(0);
  });
});
