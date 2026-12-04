import { fireEvent, screen } from "@testing-library/react";
import { ReadonlyURLSearchParams, useSearchParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderInApp } from "../../../test/render";
import { LanguageSwitch } from "./LanguageSwitch";

// The test setup puts the browser on /he/listings/listing-a.
beforeEach(() => {
  vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams("y=1") as ReadonlyURLSearchParams);
});

describe("language switch (I-2.a)", () => {
  it("AC-4: links to the same page and query string in the other language", () => {
    renderInApp(<LanguageSwitch />, { locale: "he" });
    const link = screen.getByRole("link", { name: "English" });
    expect(link).toHaveAttribute("href", "/en/listings/listing-a?y=1");
    expect(link).toHaveAttribute("lang", "en");
  });

  it("AC-4: signed in, also saves the new language on the account", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, {}));
    renderInApp(<LanguageSwitch />, {
      locale: "he",
      user: { id: "u-1", display_name: "Noa", locale: "he" },
    });
    fireEvent.click(screen.getByRole("link", { name: "English" }));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/listing/users/me");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ locale: "en" });
  });

  it("signed out, changes the page only", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<LanguageSwitch />, { locale: "he" });
    fireEvent.click(screen.getByRole("link", { name: "English" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
