import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ConversationProvider } from "@/components/conversation/ConversationProvider";
import { ConversationShell } from "@/components/conversation/ConversationShell";
import { HomeSearch } from "@/components/home/HomeSearch";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { findAnswer, USERS } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeLink } from "./HomeLink";
import { MainNav } from "./MainNav";

// 061F U5.4a, audit G-7, 065A: the primary links are Sell and Buy. The sell chat opens at the home
// page's own address, from Sell, from `?sell` or from words about selling; while it is open Sell is
// current, and Buy comes back however the chat ends.

const address = vi.hoisted(() => ({ pathname: "/en", search: "" }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: router.replace, refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => address.pathname,
  useSearchParams: () => new URLSearchParams(address.search),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BROWSING = "the browsing view";
const LOGO = "TurboBid";
const [SELLER] = USERS as UserOut[];
const LOCALES = ["en", "he"] as const;
const VIEWPORTS = ["desktop", "phone"] as const;
type Viewport = (typeof VIEWPORTS)[number];

function header(locale: Locale): Record<string, string> {
  return MESSAGES[locale].header as Record<string, string>;
}

function backLabel(locale: Locale): string {
  return (MESSAGES[locale].find as Record<string, string>).back;
}

/** The header and the home page, which `leave home` unmounts without changing the address;
 * `address changed` renders again after a test changes it, as a navigation would. */
function App() {
  const [home, setHome] = useState(true);
  const [, setRenders] = useState(0);
  return (
    <ConversationProvider>
      <HomeLink className="">{LOGO}</HomeLink>
      <MainNav />
      <button type="button" onClick={() => setHome(!home)}>
        {home ? "leave home" : "open home"}
      </button>
      <button type="button" onClick={() => setRenders((count) => count + 1)}>
        address changed
      </button>
      <ConversationShell>
        {home && (
          <HomeSearch>
            <p>{BROWSING}</p>
          </HomeSearch>
        )}
      </ConversationShell>
    </ConversationProvider>
  );
}

function renderApp(locale: Locale, user: UserOut | null = SELLER) {
  address.pathname = `/${locale}`;
  return renderInApp(<App />, { locale, user });
}

async function changeAddress(search: string) {
  address.search = search;
  await userEvent.click(screen.getByRole("button", { name: "address changed" }));
}

/** The names of the site links marked current. On a phone the links sit behind the menu
 * button, so the menu opens first; jsdom applies no media query, so both see the same nav. */
async function currentLinks(locale: Locale, viewport: Viewport): Promise<string[]> {
  if (viewport === "phone") {
    const menu = screen.getByRole("button", { name: header(locale).menu });
    if (menu.getAttribute("aria-expanded") !== "true") await userEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
  }
  const links = navLinks(locale);
  expect(links.map((link) => link.textContent)).toEqual([header(locale).sell, header(locale).buy]);
  return links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent ?? "");
}

function navLinks(locale: Locale): HTMLElement[] {
  const nav = screen.getByRole("navigation", { name: header(locale).main_label });
  return within(nav).getAllByRole("link");
}

/** A plain click on a site link; jsdom cannot navigate, so the window drops the default. */
function clickNavLink(locale: Locale, name: "sell" | "buy") {
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(navLinks(locale).find((link) => link.textContent === header(locale)[name])!);
}

function sellPlaceholder(locale: Locale): string {
  return (MESSAGES[locale].sell_chat as Record<string, string>).placeholder;
}

/** Typed words the find service reads as selling; the sell chat's own reply never comes. */
async function startSelling() {
  fetch.mockResolvedValueOnce(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
  fetch.mockReturnValueOnce(new Promise<Response>(() => {}));
  await userEvent.type(document.querySelector<HTMLInputElement>("#chat-bar input")!, "I want to sell my car{Enter}");
  expect(screen.queryByText(BROWSING)).toBeNull();
}

function clickLogo() {
  // jsdom cannot navigate; the window hears the click after React has.
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(screen.getByRole("link", { name: LOGO }));
}

let fetch: MockInstance<typeof globalThis.fetch>;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  address.search = "";
  router.replace.mockClear();
  fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, findAnswer(NOW, "en")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(LOCALES)("Sell and Buy, in %s", (locale) => {
  it("link Sell to the home page's sell view and Buy to the unfiltered home page", () => {
    renderApp(locale);
    const [sell, buy] = navLinks(locale);
    expect(sell).toHaveAttribute("href", `/${locale}?sell=1`);
    expect(buy).toHaveAttribute("href", `/${locale}`);
  });

  it("065L: set both links in bold, the current one on its ink rule", () => {
    renderApp(locale);
    for (const link of navLinks(locale)) {
      expect(link).toHaveClass("font-bold", "border-b-2", "aria-[current=page]:border-ink");
    }
  });

  describe.each(VIEWPORTS)("on %s", (viewport) => {
    it("mark Buy on live auctions, Sell while the sell chat is open, and Buy again after Back", async () => {
      renderApp(locale);
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).buy]);

      await startSelling();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).sell]);

      await userEvent.click(screen.getByRole("button", { name: backLabel(locale) }));
      expect(screen.getByText(BROWSING)).toBeVisible();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).buy]);
    });

    it("mark nothing on closed auctions, Sell while selling from there, and nothing again after Back", async () => {
      address.search = "status=closed";
      renderApp(locale);
      expect(await currentLinks(locale, viewport)).toEqual([]);

      await startSelling();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).sell]);

      await userEvent.click(screen.getByRole("button", { name: backLabel(locale) }));
      expect(await currentLinks(locale, viewport)).toEqual([]);
    });

    it("mark Buy again after the logo resets the home page", async () => {
      renderApp(locale);
      await startSelling();

      clickLogo();

      expect(screen.getByText(BROWSING)).toBeVisible();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).buy]);
    });
  });

  it("A2: Sell opens the sell view at once, with no request, and once only", async () => {
    renderApp(locale);
    clickNavLink(locale, "sell");

    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(screen.getByPlaceholderText(sellPlaceholder(locale))).toBeVisible();
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).sell]);
    // The address catches up with the click; the view is already open.
    await changeAddress("sell=1");
    clickNavLink(locale, "sell");
    expect(screen.getAllByPlaceholderText(sellPlaceholder(locale))).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("A2: signed out, Sell opens the sell view and asks for a sign-in before anything is sent", async () => {
    renderApp(locale, null);
    clickNavLink(locale, "sell");

    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(screen.getByRole("alert")).toBeVisible();
    await userEvent.type(document.querySelector<HTMLInputElement>("#chat-bar input")!, "12-345-67{Enter}");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("A2: a deep link to ?sell opens the sell view, and Back off it closes the view", async () => {
    address.search = "sell=1";
    renderApp(locale);
    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).sell]);

    await changeAddress("");
    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).buy]);
  });

  it("A2: the sell view's own Back leaves the ?sell address", async () => {
    address.search = "sell=1";
    renderApp(locale);

    await userEvent.click(screen.getByRole("button", { name: backLabel(locale) }));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(router.replace).toHaveBeenCalledWith(`/${locale}`);
  });

  it("A2: Buy in the sell view ends it for good, even before the address drops ?sell", async () => {
    address.search = "sell=1";
    renderApp(locale);

    clickNavLink(locale, "buy");
    expect(screen.getByText(BROWSING)).toBeVisible();
    await changeAddress("sell=1");
    expect(screen.getByText(BROWSING)).toBeVisible();

    await changeAddress("");
    await changeAddress("sell=1");
    expect(screen.queryByText(BROWSING)).toBeNull();
  });

  it("clear the mark while the home page is unmounted, and set it again when the same visit's sell chat comes back", async () => {
    renderApp(locale);
    await startSelling();

    await userEvent.click(screen.getByRole("button", { name: "leave home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).buy]);

    // At the same address the visit goes on, as across a language switch, and so does selling.
    await userEvent.click(screen.getByRole("button", { name: "open home" }));
    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).sell]);
  });

  it("mark nothing on a car's page after leaving the sell chat, and Buy on coming home", async () => {
    renderApp(locale);
    await startSelling();

    address.pathname = `/${locale}/listings/abc`;
    await userEvent.click(screen.getByRole("button", { name: "leave home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([]);

    address.pathname = `/${locale}`;
    await userEvent.click(screen.getByRole("button", { name: "open home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).buy]);
  });
});
