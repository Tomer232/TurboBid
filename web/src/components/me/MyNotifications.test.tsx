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

// Tests have no app router, so a link records where it would go.
vi.mock("next/link", () => ({
  default: ({ href, onClick, ...props }: ComponentProps<"a">) => (
    <a
      {...props}
      href={String(href)}
      onClick={(event) => {
        onClick?.(event);
        event.preventDefault();
        navigation.router.push(String(href));
      }}
    />
  ),
}));

// The stored email of a sale names the other party's address (009); the web never shows it.
const PRIVATE_EMAIL = "dealer@example.test";
const USER: UserOut = { id: "user-a", display_name: "Dana", locale: "he" };
const API = "/api/listing/users/me/notifications";
const COUNT_URL = `${API}?page=1&page_size=1`;
const LIST_URL = `${API}?page=1&page_size=20`;
const FIRST: MyNotificationOut = {
  id: "first",
  kind: "question_for_seller",
  listing_id: "listing-a",
  listing_title: { en: "Family car", he: "רכב משפחתי" },
  subject: `Write to ${PRIVATE_EMAIL}`,
  body: `<b>Was it serviced?</b> Buyer: Dana (${PRIVATE_EMAIL})`,
  read: false,
  created_at: "2026-12-05T15:09:00Z",
  path: "listings/listing-a#questions-heading",
};
const READ_URL = `${API}/${FIRST.id}/read`;
const FIRST_DETAILS = "A buyer asked about your car. Your reply appears on the listing for every buyer.";
const SECOND_DETAILS = "Your listing did not pass its checks, so it is not live yet. Open it to see what to fix.";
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

const KINDS = [
  "listing_live", "check_failed", "outbid", "question_for_seller", "question_answered",
  "auction_won", "auction_sold", "auction_unsold", "bid_received", "listing_changed",
] as const;

function detailsOf(locale: "en" | "he", kind: (typeof KINDS)[number]): string {
  return { en: english, he: hebrew }[locale].notifications.kinds[kind].details;
}

const RECENT_URL = `${API}?page=1&page_size=5`;
const READ_ALL_URL = `${API}/read`;

function expectNoStoredEmail(): void {
  const text = document.body.innerHTML;
  expect(text).not.toContain(PRIVATE_EMAIL);
  expect(text).not.toContain(FIRST.subject);
  expect(text).not.toContain("Was it serviced?");
}

function urlsOf(fetchMock: { mock: { calls: unknown[][] } }): unknown[] {
  return fetchMock.mock.calls.map(([url]) => url);
}

beforeEach(() => {
  navigation.pathname = "/en/me/notifications";
  navigation.query = "";
  navigation.router.replace.mockClear();
  navigation.router.push.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
});

describe("notifications bell and menu", () => {
  it.each([
    { locale: "en", title: "Notifications", three: "3 unread notifications", many: "120 unread notifications" },
    { locale: "he", title: "התראות", three: "3 התראות שלא נקראו", many: "120 התראות שלא נקראו" },
  ] as const)("NL-3 / AC-3: badge and accessible name in $locale", async ({ locale, title, three, many }) => {
    for (const [count, label, badge] of [[3, three, "3"], [0, title, ""], [120, many, "99+"]] as const) {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { unread_count: count }));
      const view = renderInApp(<StrictMode><SiteHeader /></StrictMode>, { user: USER, locale });
      const bell = await screen.findByRole("button", { name: label });
      expect(bell).toHaveAttribute("aria-haspopup", "dialog");
      expect(bell.textContent).toBe(badge);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][0]).toBe(COUNT_URL);
      view.unmount();
      fetchMock.mockRestore();
    }
  });

  it.each(["en", "he"] as const)("NL-3 / AC-3: the signed-out header in %s has no bell", (locale) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<SiteHeader />, { user: null, locale });
    expect(screen.queryByRole("button", { name: /Notifications|התראות/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Notifications|התראות/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("NL-4 / AC-4, 061D A8: fetches once per path or query navigation; a failure says the count is unavailable, never zero", async () => {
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
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
    await screen.findByRole("button", { name: "3 unread notifications" });
    navigation.pathname = "/en";
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Navigate 0" }));
    await screen.findByRole("button", { name: "2 unread notifications" });
    navigation.query = "status=closed";
    await user.click(screen.getByRole("button", { name: "Navigate 1" }));
    expect((await screen.findByRole("button", { name: "Notifications, unread count unavailable" })).textContent).toBe("–");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(urlsOf(fetchMock)).toEqual([COUNT_URL, COUNT_URL, COUNT_URL]);
  });

  it("NL-5 / AC-8: the signed-in menu links to notifications", async () => {
    renderInApp(<SignedInMenu user={USER} />, { user: USER });
    await userEvent.setup().click(screen.getByRole("button", { name: "Dana" }));
    expect(screen.getByRole("menuitem", { name: "Notifications" })).toHaveAttribute("href", "/en/me/notifications");
  });
});

describe("notifications popup", () => {
  it.each([
    { locale: "en", bell: "3 unread notifications", summary: "New question about Family car", viewAll: "View all notifications" },
    { locale: "he", bell: "3 התראות שלא נקראו", summary: "שאלה חדשה על רכב משפחתי", viewAll: "לכל ההתראות" },
  ] as const)("opening in $locale shows the five most recent and marks nothing", async ({ locale, bell, summary, viewAll }) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url === COUNT_URL ? jsonResponse(200, { unread_count: 3 }) : jsonResponse(200, page([FIRST, SECOND], { unread_count: 3 })));
    renderInApp(<SiteHeader />, { user: USER, locale });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: bell }));

    const popup = await screen.findByRole("dialog");
    const rows = await within(popup).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const first = within(rows[0]).getByRole("link");
    expect(first).toHaveTextContent(summary);
    expect(first).toHaveAttribute("href", `/${locale}/me/notifications?open=${FIRST.id}`);
    expect(within(rows[0]).getByText(locale === "en" ? "Unread" : "לא נקראה")).toBeVisible();
    expect(within(popup).getByRole("link", { name: viewAll })).toHaveAttribute("href", `/${locale}/me/notifications`);
    expect(urlsOf(fetchMock)).toEqual([COUNT_URL, RECENT_URL]);
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
  });

  it("Escape and the close button dismiss it and return focus to the bell", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url === COUNT_URL ? jsonResponse(200, { unread_count: 0 }) : jsonResponse(200, page([SECOND])));
    renderInApp(<SiteHeader />, { user: USER });
    const user = userEvent.setup();
    const bell = await screen.findByRole("button", { name: "Notifications" });
    await user.click(bell);
    await screen.findByRole("dialog");
    expect(bell).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bell).toHaveFocus();

    await user.click(bell);
    await user.click(await screen.findByRole("button", { name: "Close notifications" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bell).toHaveFocus();
  });

  it("selecting a row closes it and opens that row on the notifications page", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url === COUNT_URL ? jsonResponse(200, { unread_count: 1 }) : jsonResponse(200, page([FIRST], { unread_count: 1 })));
    renderInApp(<SiteHeader />, { user: USER });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "1 unread notification" }));
    await user.click(await screen.findByRole("link", { name: /New question/ }));
    expect(navigation.router.push).toHaveBeenCalledExactlyOnceWith(`/en/me/notifications?open=${FIRST.id}`);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("mark all as read posts once and clears the count and the rows' markers", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 2 });
      if (url === RECENT_URL) return jsonResponse(200, page([FIRST, { ...SECOND, read: false }], { unread_count: 2 }));
      return jsonResponse(200, { unread_count: 0 });
    });
    renderInApp(<SiteHeader />, { user: USER });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "2 unread notifications" }));
    const popup = await screen.findByRole("dialog");
    await waitFor(() => expect(within(popup).getAllByText("Unread")).toHaveLength(2));
    await user.click(within(popup).getByRole("button", { name: "Mark all as read" }));

    await waitFor(() => expect(within(popup).queryByText("Unread")).toBeNull());
    expect(screen.getByRole("button", { name: "Notifications" }).textContent).toBe("");
    expect(within(popup).queryByRole("button", { name: "Mark all as read" })).toBeNull();
    expect(urlsOf(fetchMock)).toEqual([COUNT_URL, RECENT_URL, READ_ALL_URL]);
    expect(fetchMock.mock.calls[2][1]?.method).toBe("POST");
  });

  it("a failed mark all keeps the count and the markers and says why", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 1 });
      if (url === RECENT_URL) return jsonResponse(200, page([FIRST], { unread_count: 1 }));
      throw new Error("offline");
    });
    renderInApp(<SiteHeader />, { user: USER });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "1 unread notification" }));
    const popup = await screen.findByRole("dialog");
    await user.click(await within(popup).findByRole("button", { name: "Mark all as read" }));
    expect(await within(popup).findByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    expect(within(popup).getByText("Unread")).toBeVisible();
    expect(screen.getByRole("button", { name: "1 unread notification" })).toBeInTheDocument();
  });

  it("a failed load shows the problem and retry loads the rows", async () => {
    let recentCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 0 });
      recentCalls += 1;
      if (recentCalls === 1) throw new Error("offline");
      return jsonResponse(200, page([SECOND]));
    });
    renderInApp(<SiteHeader />, { user: USER });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notifications" }));
    const popup = await screen.findByRole("dialog");
    expect(await within(popup).findByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    await user.click(within(popup).getByRole("button", { name: "Retry" }));
    expect(await within(popup).findByRole("link", { name: /Checks failed/ })).toBeVisible();
    expect(within(popup).queryByRole("alert")).toBeNull();
  });

  it("no notifications: the empty line and no mark all", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url === COUNT_URL ? jsonResponse(200, { unread_count: 0 }) : jsonResponse(200, page([])));
    renderInApp(<SiteHeader />, { user: USER });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Notifications" }));
    const popup = await screen.findByRole("dialog");
    expect(await within(popup).findByText(/No notifications yet/)).toBeVisible();
    expect(within(popup).queryByRole("button", { name: "Mark all as read" })).toBeNull();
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
    const toggles = rows.map((row) => within(row).getByRole("button"));
    expect(toggles[0]).toHaveTextContent(summary);
    expect(toggles[1]).toHaveTextContent(second);
    expect(toggles.map((toggle) => toggle.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(toggles[0].querySelector("bdi")).toHaveAttribute("dir", "auto");
    expect(toggles[0].querySelector("bdi")).toHaveTextContent(FIRST.listing_title[locale]);
    expect(within(rows[0]).getByText(date)).toHaveAttribute("dir", "ltr");
    // Details stay collapsed until a row is expanded.
    expect(within(rows[0]).getByText(detailsOf(locale, "question_for_seller"))).not.toBeVisible();
    expect(within(rows[1]).getByText(detailsOf(locale, "check_failed"))).not.toBeVisible();
    expectNoStoredEmail();
  });

  it.each(["en", "he"] as const)("NL-6.a / AC-5: every notification kind has a %s title, car description, details and action", (locale) => {
    const kinds = { en: english, he: hebrew }[locale].notifications.kinds;
    expect(kinds).toEqual(Object.fromEntries(KINDS.map((kind) => [kind, {
      title: expect.any(String),
      description: expect.stringContaining("<foreign>{car}</foreign>"),
      // Fixed text: no placeholder can carry stored email values into the page.
      details: expect.stringMatching(/^[^{}<>@]+$/),
      action: expect.stringMatching(/^[^{}<>@]+$/),
    }])));
  });

  it.each(["en", "he"] as const)("NL-6.a, spec 040 security: every kind expanded in %s shows its details, never the stored email", async (locale) => {
    const items = KINDS.map((kind, index) => ({ ...FIRST, id: `item-${index}`, kind, read: true }));
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, page(items)));
    renderInApp(<MyNotifications />, { user: USER, locale });
    const user = userEvent.setup();
    const rows = await screen.findAllByRole("listitem");
    for (const [index, kind] of KINDS.entries()) {
      await user.click(within(rows[index]).getByRole("button"));
      expect(within(rows[index]).getByText(detailsOf(locale, kind))).toBeVisible();
      const catalogue = { en: english, he: hebrew }[locale].notifications.kinds[kind];
      expect(within(rows[index]).getByRole("link", { name: catalogue.action })).toHaveAttribute("href", `/${locale}/${FIRST.path}`);
    }
    expectNoStoredEmail();
  });

  it("NL-7 / AC-6: opening marks nothing; expanding unread shows details, posts once and updates the bell", async () => {
    const mark = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 3 });
      if (url === LIST_URL) return jsonResponse(200, page([FIRST, SECOND]));
      return mark.promise;
    });
    renderInApp(<StrictMode><SiteHeader /><MyNotifications /></StrictMode>, { user: USER });

    await screen.findByRole("button", { name: "3 unread notifications" });
    const rows = await screen.findAllByRole("listitem");
    expect(urlsOf(fetchMock)).toEqual([COUNT_URL, LIST_URL]);
    expect(within(rows[0]).getByText("Unread")).toBeVisible();
    expect(within(rows[1]).queryByText("Unread")).toBeNull();
    const toggle = within(rows[0]).getByRole("button");
    const user = userEvent.setup();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(rows[0]).getByText(FIRST_DETAILS)).toBeVisible();
    expect(within(rows[0]).getByRole("link", { name: "Reply on your listing" })).toHaveAttribute("href", `/en/${FIRST.path}`);
    expectNoStoredEmail();
    expect(urlsOf(fetchMock)).toEqual([COUNT_URL, LIST_URL, READ_URL]);
    expect(fetchMock.mock.calls[2][1]?.method).toBe("POST");
    mark.resolve(jsonResponse(200, { unread_count: 2 }));
    await screen.findByRole("button", { name: "2 unread notifications" });
    expect(within(rows[0]).queryByText("Unread")).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(within(rows[1]).getByRole("button"));
    expect(within(rows[1]).getByText(SECOND_DETAILS)).toBeVisible();
    expect(within(rows[1]).getByRole("link", { name: "Fix your listing" })).toHaveAttribute("href", `/en/${SECOND.path}`);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it("NL-7: ?open= expands that row and marks it read; another row can be expanded too", async () => {
    navigation.query = `open=${FIRST.id}`;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 2 });
      if (url === LIST_URL) return jsonResponse(200, page([FIRST, { ...SECOND, read: false }]));
      return jsonResponse(200, { unread_count: 1 });
    });
    renderInApp(<StrictMode><SiteHeader /><MyNotifications /></StrictMode>, { user: USER });

    const rows = await screen.findAllByRole("listitem");
    expect(within(rows[0]).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(within(rows[0]).getByText(FIRST_DETAILS)).toBeVisible();
    expect(within(rows[1]).getByRole("button")).toHaveAttribute("aria-expanded", "false");
    await screen.findByRole("button", { name: "1 unread notification" });
    expect(within(rows[0]).queryByText("Unread")).toBeNull();
    expect(within(rows[1]).getByText("Unread")).toBeVisible();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    await userEvent.setup().click(within(rows[1]).getByRole("button"));
    expect(within(rows[0]).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(within(rows[1]).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(urlsOf(fetchMock).filter((url) => String(url).endsWith("/read"))).toEqual([READ_URL, `${API}/${SECOND.id}/read`]);
  });

  it("NL-7: choosing the same popup item again reopens its row after it was collapsed", async () => {
    navigation.query = `open=${FIRST.id}`;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 1 });
      if (url === LIST_URL) return jsonResponse(200, page([FIRST], { unread_count: 1 }));
      if (url === RECENT_URL) return jsonResponse(200, page([FIRST], { page_size: 5, unread_count: 1 }));
      return jsonResponse(200, { unread_count: 0 });
    });
    renderInApp(<StrictMode><SiteHeader /><MyNotifications /></StrictMode>, { user: USER });
    const toggle = within((await screen.findAllByRole("listitem"))[0]).getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "Notifications" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: "Notifications" }));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("link", { name: /New question/ }));
    // The URL is already `?open=first`, so the navigation alone would change nothing.
    expect(navigation.router.push).toHaveBeenCalledExactlyOnceWith(`/en/me/notifications?open=${FIRST.id}`);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(FIRST_DETAILS)).toBeVisible();
    expect(urlsOf(fetchMock).filter((url) => String(url).endsWith("/read"))).toEqual([READ_URL]);
  });

  it("NL-7: ignores a count that returns after an item is marked", async () => {
    const count = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return count.promise;
      if (url === LIST_URL) return jsonResponse(200, page([FIRST]));
      return jsonResponse(200, { unread_count: 0 });
    });
    renderInApp(<><SiteHeader /><MyNotifications /></>, { user: USER });
    await userEvent.setup().click(await screen.findByRole("button", { name: /New question/ }));
    expect(urlsOf(fetchMock)).toContain(READ_URL);
    await waitFor(() => expect(screen.queryByText("Unread")).toBeNull());
    await act(async () => count.resolve(jsonResponse(200, { unread_count: 3 })));
    expect(screen.getByRole("button", { name: "Notifications" }).textContent).toBe("");
  });

  it("NL-7: a failed read keeps the marker and still shows the details", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === LIST_URL) return jsonResponse(200, page([FIRST]));
      throw new Error("offline");
    });
    renderInApp(<MyNotifications />, { user: USER });
    await userEvent.setup().click(await screen.findByRole("button", { name: /New question/ }));
    expect(screen.getByRole("link", { name: "Reply on your listing" })).toBeVisible();
    await waitFor(() => expect(urlsOf(fetchMock)).toEqual([LIST_URL, READ_URL]));
    expect(screen.getByText("Unread")).toBeVisible();
  });

  it("W-8, NL-7: a delayed single read cannot undo mark all on the bell", async () => {
    const single = Promise.withResolvers<Response>();
    const items = [FIRST, { ...SECOND, read: false }];
    let unread = 2;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === READ_URL) return single.promise;
      if (url === READ_ALL_URL) unread = 0;
      return jsonResponse(200, page(items, { unread_count: unread }));
    });
    renderInApp(<><SiteHeader /><MyNotifications /></>, { user: USER });
    const user = userEvent.setup();
    const rows = await screen.findAllByRole("listitem");
    await user.click(within(rows[0]).getByRole("button"));
    expect(urlsOf(fetchMock)).toContain(READ_URL);
    await user.click(await screen.findByRole("button", { name: "2 unread notifications" }));
    const popup = await screen.findByRole("dialog");
    await user.click(await within(popup).findByRole("button", { name: "Mark all as read" }));
    await screen.findByRole("button", { name: "Notifications" });
    await act(async () => single.resolve(jsonResponse(200, { unread_count: 1 })));
    await waitFor(() => expect(urlsOf(fetchMock).filter((url) => url === COUNT_URL)).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Notifications" })).toHaveTextContent(/^$/);
    for (const row of rows) expect(within(row).queryByText("Unread")).toBeNull();
  });

  it("marking all read in the popup clears the page's markers", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === COUNT_URL) return jsonResponse(200, { unread_count: 1 });
      if (url === LIST_URL) return jsonResponse(200, page([FIRST], { unread_count: 1 }));
      if (url === RECENT_URL) return jsonResponse(200, page([FIRST], { page_size: 5, unread_count: 1 }));
      return jsonResponse(200, { unread_count: 0 });
    });
    renderInApp(<><SiteHeader /><MyNotifications /></>, { user: USER });
    const user = userEvent.setup();
    const pageRow = (await screen.findAllByRole("listitem"))[0];
    await user.click(await screen.findByRole("button", { name: "1 unread notification" }));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(within(pageRow).queryByText("Unread")).toBeNull());
  });

  it("NL-6: show more appends a second page without marking items read", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({ ...FIRST, id: `item-${index}` }));
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, page(firstPage, { total: 21 })))
      .mockResolvedValueOnce(jsonResponse(200, page([SECOND], { page: 2, total: 21 })));
    renderInApp(<MyNotifications />, { user: USER });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Checks failed/ });
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(21);
    expect(within(rows[20]).getByRole("button")).toHaveTextContent("Checks failed");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(urlsOf(fetchMock)).toEqual([LIST_URL, `${API}?page=2&page_size=20`]);
  });

  it("NL-8 / AC-7: the empty message sends no mark-read", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, page([])));
    renderInApp(<MyNotifications />, { user: USER });
    expect(await screen.findByText("No notifications yet. Emails about your listings, bids and questions will also appear here.")).toBeVisible();
    expect(urlsOf(fetchMock)).toEqual([LIST_URL]);
  });

  it("NL-8 / AC-7: shows the problem and retry reloads the first page", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(jsonResponse(200, page([FIRST])));
    renderInApp(<MyNotifications />, { user: USER });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /New question/ })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(urlsOf(fetchMock)).toEqual([LIST_URL, LIST_URL]);
  });

  it("NL-8: signed-out visitors are sent to sign in with a return path", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<MyNotifications />, { user: null });
    expect(navigation.router.replace).toHaveBeenCalledWith("/en/sign-in?next=%2Fme%2Fnotifications");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
