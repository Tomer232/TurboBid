import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderInApp } from "../../../test/render";
import { AuthPage } from "./AuthPage";

describe("the sign-in and sign-up page frame (spec 046 RV-10)", () => {
  it.each(["en", "he"] as const)("AC-11: in %s, the TurboBid logo as one image and no concept artwork", (locale) => {
    renderInApp(<AuthPage><form aria-label="Sign in" /></AuthPage>, { locale });
    const logo = screen.getByRole("img", { name: "TurboBid" });
    expect(logo).toHaveTextContent("TurboBid");
    expect(logo).toHaveAttribute("dir", "ltr");
    expect(logo.querySelector(".text-brand")).toHaveTextContent("Bid");
    // On a phone the panel stays hidden, as before.
    expect(logo.parentElement).toHaveClass("max-lg:hidden");
    expect(document.querySelector("img, figure")).toBeNull();
  });
});
