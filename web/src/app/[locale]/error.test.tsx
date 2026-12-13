import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import { renderInApp } from "../../../test/render";
import RouteError from "./error";

const LOCALES: Locale[] = ["he", "en"];

describe.each(LOCALES)("route error recovery in %s (ER1, 061G U6.5)", (locale) => {
  const t = (MESSAGES[locale] as { route_error: Record<string, string> }).route_error;

  it("shows the heading in the page language and moves focus to it", () => {
    renderInApp(<RouteError retry={vi.fn()} />, { locale });
    const heading = screen.getByRole("heading", { level: 1, name: t.title });
    expect(heading).toHaveFocus();
    expect(screen.getByText(t.body)).toBeInTheDocument();
  });

  it("retries the failed segment from a button", () => {
    const retry = vi.fn();
    renderInApp(<RouteError retry={retry} />, { locale });
    fireEvent.click(screen.getByRole("button", { name: t.retry }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("links home in the same language, so a fresh tab has a way out", () => {
    renderInApp(<RouteError retry={vi.fn()} />, { locale });
    expect(screen.getByRole("link", { name: t.home })).toHaveAttribute("href", `/${locale}`);
  });
});
