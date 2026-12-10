import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInMenu } from "@/components/header/SignedInMenu";
import { SiteHeader } from "@/components/header/SiteHeader";
import type { MyNotificationOut, MyNotificationPage, UserOut } from "@/lib/api/types";
import english from "../../../messages/ui/en.json";
import hebrew from "../../../messages/ui/he.json";
import { jsonResponse, renderInApp } from "../../../test/render";
import { MyNotifications } from "./MyNotifications";

const navigation = vi.hoisted(() => ({
  pathname: "/en/me/notifications",
  query: "",
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.query),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

vi.mock("next/link", async (importOriginal) => {
  const { default: NextLink } = await importOriginal<typeof import("next/link")>();
  return {
    default: (props: ComponentProps<typeof NextLink>) => {
      const { href, onNavigate, children } = props;
      if (!onNavigate) return <NextLink {...props} />;
      return (
        <a href={String(href)} onClick={(event) => {
          event.preventDefault();
          let cancelled = false;
          onNavigate({ preventDefault: () => { cancelled = true; } });
          if (!cancelled) navigation.router.push(href);
        }}>
          {children}
        </a>
      );
    },
  };
});

const USER: UserOut = { id: "user-a", display_name: "Dana", locale: "he" };
const API = "/api/listing/users/me/notifications";
const COUNT_URL = `${API}?page=1&page_size=1`;
const LIST_URL = `${API}?page=1&page_size=20`;
const FIRST: MyNotificationOut = {
  id: "first",
  kind: "question_for_seller",
  listing_id: "listing-a",
  listing_title: { en: "Family car", he: "רכב משפחתי" },
  subject: "שאלה על הרכב שלך",
  body: "<b>Was it serviced?</b> dealer@example.test",
  read: false,
  created_at: "2026-12-05T15:09:00Z",
  path: "listings/listing-a#questions-heading",
};
const READ_URL = `${API}/${FIRST.id}/read`;
const SECOND: MyNotificationOut = {
  ...FIRST,
  id: "second",
  kind: "check_failed",
  subject: "Please check your listing",
  read: true,
  created_at: "2026-12-04T14:00:00Z",
  path: "sell/listing-a",
};

function page(items: MyNotificationOut[], extras: Partial<MyNotificationPage> = {}): MyNotificationPage {
  return { items, page: 1, page_size: 20, total: items.length, unread_count: 0, ...extras };
}

beforeEach(() => {
  navigation.pathname = "/en/me/notifications";
  navigation.query = "";
  navigation.router.replace.mockClear();
  navigation.router.push.mockClear();
});

describe("notifications bell and menu", () => {
  it.each([
    { locale: "en", title: "Notifications", three: "3 unread notifications", many: "120 unread notifications" },
    { locale: "he", title: "התראות", three: "3 התראות שלא נקראו", many: "120 התראות שלא נקראו" },
  ] as const)("NL-3 / AC-3: badge and accessible name in $locale", async ({ locale, title, three, many }) => {
    for (const [count, label, badge] of [[3, three, "3"], [0, title, ""], [120, many, "99+"]] as const) {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { unread_count: count }));
      const view = renderInApp(<StrictMode><SiteHeader /></StrictMode>, { user: USER, locale });
      const link = await screen.findByRole("link", { name: label });
      expect(link).toHaveAttribute("href", `/${locale}/me/notifications`);
      expect(link.textContent).toBe(badge);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][0]).toBe(COUNT_URL);
      view.unmount();
      fetchMock.mockRestore();
    }
  });

  it.each(["en", "he"] as const)("NL-3 / AC-3: the signed-out header in %s has no bell", (locale) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<SiteHeader />, { user: null, locale });
    expect(screen.queryByRole("link", { name: /Notifications|התראות/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("NL-4 / AC-4: fetches once per path or query navigation, and a failure clears the badge silently", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { unread_count: 3 }))
      .mockResolvedValueOnce(jsonResponse(200, { unread_count: 2 }))
      .mockRejectedValueOnce(new Error("offline"));

    function HeaderWithNavigation() {
      const [visits, setVisits] = useState(0);
      return (
        <>
          <SiteHeader />
          <button onClick={() => setVisits(visits + 1)}>Navigate {visits}</button>
        </>
      );
    }

    renderInApp(<HeaderWithNavigation />, { user: USER });
    expect(screen.getByRole("link", { name: "Notifications" })).toBeInTheDocument();
    await screen.findByRole("link", { name: "3 unread notifications" });
    navigation.pathname = "/en";
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Navigate 0" }));
    await screen.findByRole("link", { name: "2 unread notifications" });
    navigation.query = "status=closed";
    await user.click(screen.getByRole("button", { name: "Navigate 1" }));
    expect((await screen.findByRole("link", { name: "Notifications" })).textContent).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([COUNT_URL, COUNT_URL, COUNT_URL]);
  });

  it("NL-5 / AC-8: the signed-in menu links to notifications", async () => {
    renderInApp(<SignedInMenu user={USER} />, { user: USER });
    await userEvent.setup().click(screen.getByRole("button", { name: "Dana" }));
    expect(screen.getByRole("menuitem", { name: "Notifications" })).toHaveAttribute("href", "/en/me/notifications");
  });
});

describe("my notifications", () => {
  it.each([
    { locale: "en", date: "05/12/2026, 17:09", summary: "New question about Family car", second: "Checks failed for Family car" },
    { locale: "he", date: "5.12.2026, 17:09", summary: "שאלה חדשה על רכב משפחתי", second: "הבדיקות נכשלו עבור רכב משפחתי" },
  ] as const)("NL-6, NL-6.a, NL-9 / AC-5: localized summary, API order and Israel time in $locale", async ({ locale, date, summary, second }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, page([FIRST, SECOND])));
    renderInApp(<MyNotifications />, { user: USER, locale });

    const rows = await screen.findAllByRole("listitem");
    const links = rows.map((row) => within(row).getByRole("link"));
    expect(links[0]).toHaveTextContent(summary);
    expect(links[1]).toHaveTextContent(second);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`/${locale}/${FIRST.path}`, `/${locale}/${SECOND.path}`]);
    expect(links[0].querySelector("bdi")).toHaveAttribute("dir", "auto");
    expect(links[0].querySelector("bdi")).toHaveTextContent(FIRST.listing_title[locale]);
    expect(within(rows[0]).getByText(date)).toHaveAttribute("dir", "ltr");
    expect(screen.queryByText(FIRST.subject)).toBeNull();
    expect(screen.queryByText(SECOND.subject)).toBeNull();
    expect(screen.queryByText(/dealer@example\.test|Was it serviced/)).toBeNull();
    expect(rows[0].querySelector("details")).toBeNull();
  });

  it.each(["en", "he"] as const)("NL-6.a / AC-5: every notification kind has a %s title and car description", (locale) => {
    const kinds = { en: english, he: hebrew }[locale].notifications.kinds;
    expect(kinds).toEqual(Object.fromEntries([
      "listing_live", "check_failed", "outbid", "question_for_seller", "question_answered",
      "auction_won", "auction_sold", "auction_unsold", "bid_received", "listing_changed",
    ].map((kind) => [kind, { title: expect.any(String), description: expect.stringContaining("<foreign>{car}</foreign>") }])));
  });

  it("NL-7 / AC-6: opening marks nothing; pressing unread posts once, updates the bell, then navigates", async () => {
    const mark = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 3 });
      if (url === LIST_URL) return jsonResponse(200, page([FIRST, SECOND]));
      return mark.promise;
    });
    renderInApp(<StrictMode><SiteHeader /><MyNotifications /></StrictMode>, { user: USER });

    await screen.findByRole("link", { name: "3 unread notifications" });
    const rows = await screen.findAllByRole("listitem");
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([COUNT_URL, LIST_URL]);
    expect(within(rows[0]).getByText("Unread")).toBeVisible();
    expect(within(rows[1]).queryByText("Unread")).toBeNull();
    const link = within(rows[0]).getByRole("link");
    const user = userEvent.setup();
    await user.click(link);
    await user.click(link);
    expect(navigation.router.push).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([COUNT_URL, LIST_URL, READ_URL]);
    expect(fetchMock.mock.calls[2][1]?.method).toBe("POST");
    mark.resolve(jsonResponse(200, { unread_count: 2 }));
    await screen.findByRole("link", { name: "2 unread notifications" });
    expect(within(rows[0]).queryByText("Unread")).toBeNull();
    expect(navigation.router.push).toHaveBeenCalledExactlyOnceWith(`/en/${FIRST.path}`);

    await user.click(within(rows[1]).getByRole("link"));
    expect(navigation.router.push).toHaveBeenLastCalledWith(`/en/${SECOND.path}`);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("NL-7 / AC-6: ignores a count that returns after an item is marked", async () => {
    const count = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return count.promise;
      if (url === LIST_URL) return jsonResponse(200, page([FIRST]));
      return jsonResponse(200, { unread_count: 0 });
    });
    renderInApp(<><SiteHeader /><MyNotifications /></>, { user: USER });
    await userEvent.setup().click(await screen.findByRole("link", { name: /New question/ }));
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(READ_URL);
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalled());
    await act(async () => count.resolve(jsonResponse(200, { unread_count: 3 })));
    expect(screen.getByRole("link", { name: "Notifications" }).textContent).toBe("");
  });

  it.each(["failure", "timeout"])("NL-7 / AC-6: read %s still navigates and keeps the marker", async (outcome) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (url === LIST_URL) return jsonResponse(200, page([FIRST]));
      if (outcome === "failure") throw new Error("offline");
      return new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    });
    renderInApp(<MyNotifications />, { user: USER });
    await userEvent.setup().click(await screen.findByRole("link", { name: /New question/ }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/en/${FIRST.path}`), { timeout: 1_500 });
    expect(screen.getByText("Unread")).toBeVisible();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([LIST_URL, READ_URL]);
  });

  it("NL-6: show more appends a second page without marking items read", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({ ...FIRST, id: `item-${index}` }));
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, page(firstPage, { total: 21 })))
      .mockResolvedValueOnce(jsonResponse(200, page([SECOND], { page: 2, total: 21 })));
    renderInApp(<MyNotifications />, { user: USER });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("link", { name: /Checks failed/ });
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(21);
    expect(within(rows[20]).getByRole("link")).toHaveTextContent("Checks failed");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([LIST_URL, `${API}?page=2&page_size=20`]);
  });

  it("NL-8 / AC-7: the empty message sends no mark-read", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, page([])));
    renderInApp(<MyNotifications />, { user: USER });
    expect(await screen.findByText("No notifications yet. Emails about your listings, bids and questions will also appear here.")).toBeVisible();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([LIST_URL]);
  });

  it("NL-8 / AC-7: shows the problem and retry reloads the first page", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(jsonResponse(200, page([FIRST])));
    renderInApp(<MyNotifications />, { user: USER });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: /New question/ })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([LIST_URL, LIST_URL]);
  });

  it("NL-8: signed-out visitors are sent to sign in with a return path", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<MyNotifications />, { user: null });
    expect(navigation.router.replace).toHaveBeenCalledWith("/en/sign-in?next=%2Fme%2Fnotifications");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
