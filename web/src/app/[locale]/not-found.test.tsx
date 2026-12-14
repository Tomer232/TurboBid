import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import { renderInApp } from "../../../test/render";
import NotFound from "./not-found";

const LOCALES: Locale[] = ["he", "en"];

describe.each(LOCALES)("404 recovery in %s (061G U6.3)", (locale) => {
  const t = (MESSAGES[locale] as { not_found: Record<string, string> }).not_found;

  it("names the page, says why, and links back to all cars in the same language", () => {
    const { container } = renderInApp(<NotFound />, { locale });
    expect(screen.getByRole("heading", { level: 1, name: t.title })).toBeInTheDocument();
    expect(screen.getByText(t.body)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t.back })).toHaveAttribute("href", `/${locale}`);
    // The drawing is decoration only: nothing in it is read out.
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
