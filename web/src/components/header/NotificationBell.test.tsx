import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { UserOut } from "@/lib/api/types";
import { jsonResponse, renderInApp } from "../../../test/render";
import { NotificationBell } from "./NotificationBell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/en/me/bids",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const USER: UserOut = { id: "user-a", display_name: "Dana", locale: "en" };

function countAnswer(unread: number): Response {
  return jsonResponse(200, { items: [], page: 1, page_size: 1, total: 0, unread_count: unread });
}

function countMark(): HTMLElement | null {
  return document.querySelector("[data-unread]");
}

let fetch: MockInstance<typeof globalThis.fetch>;

beforeEach(() => {
  fetch = vi.spyOn(globalThis, "fetch");
});

describe("the bell's unread count (NL-3, 061D U3.4 A8)", () => {
  it.each([
    ["en", "Notifications"],
    ["he", "התראות"],
  ] as const)("in /%s, zero unread shows no count and the plain name", async (locale, name) => {
    fetch.mockResolvedValue(countAnswer(0));
    renderInApp(<NotificationBell />, { locale, user: USER });
    expect(await screen.findByRole("button", { name })).toBeInTheDocument();
    expect(countMark()).toBeNull();
  });

  it("three unread show the number and say it", async () => {
    fetch.mockResolvedValue(countAnswer(3));
    renderInApp(<NotificationBell />, { user: USER });
    expect(await screen.findByRole("button", { name: "3 unread notifications" })).toBeInTheDocument();
    expect(countMark()).toHaveAttribute("data-unread", "3");
  });

  it.each([
    ["en", "Notifications, unread count unavailable"],
    ["he", "התראות, מספר ההתראות שלא נקראו אינו זמין"],
  ] as const)("A8: in /%s a failed count says it is unavailable, never zero", async (locale, name) => {
    fetch.mockResolvedValue(jsonResponse(503, { type: "about:blank", title: "Unavailable", status: 503, code: "unavailable" }));
    renderInApp(<NotificationBell />, { locale, user: USER });
    const bell = await screen.findByRole("button", { name });
    expect(countMark()).toHaveAttribute("data-unread", "unavailable");
    expect(bell).not.toHaveAccessibleName(locale === "en" ? "Notifications" : "התראות");
  });

  it("signed out, there is no bell and no count request", () => {
    renderInApp(<NotificationBell />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
