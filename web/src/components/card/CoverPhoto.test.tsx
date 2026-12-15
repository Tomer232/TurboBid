import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { asCard, endingSoonListing, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { CompactCard } from "./CompactCard";
import { CoverPhoto } from "./CoverPhoto";
import { ListingCard } from "./ListingCard";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const FIRST = "/api/v1/listings/a/photos/first";
const SECOND = "/api/v1/listings/a/photos/second";

function slot(path: string | undefined) {
  return <CoverPhoto path={path} sizes="96px" className="object-cover" fallbackClassName="type-label" />;
}

describe("the cover photo and its fallback (061D U3.2b)", () => {
  it("U3.2b: a car with no cover shows the fallback and asks for no image", () => {
    renderInApp(slot(undefined));
    expect(screen.getByText("No photo")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  // The browser tests tell a 404 apart from a decode failure; both reach the same handler.
  it("U3.2b: a cover that fails to load shows the fallback, with no retry", () => {
    renderInApp(slot(FIRST));
    fireEvent.error(document.querySelector("img")!);
    expect(screen.getByText("No photo")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  // The server's page drew the cover and the browser failed it before React took over, so no
  // error event is left to hear; the element itself says it has nothing to show.
  it("U3.2b: a cover that failed before the page came alive shows the fallback", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    renderInApp(slot(FIRST));
    expect(screen.getByText("No photo")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("U3.2b: a new source after a failure shows the replacement image", () => {
    function ChangingCover() {
      const [path, setPath] = useState(FIRST);
      return (
        <>
          {slot(path)}
          <button type="button" onClick={() => setPath(SECOND)}>Next photo</button>
        </>
      );
    }
    renderInApp(<ChangingCover />);
    fireEvent.error(document.querySelector("img")!);
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(screen.queryByText("No photo")).toBeNull();
    expect(document.querySelector("img")!.getAttribute("src")).toContain("second");
  });

  it.each(["en", "he"] as const)("U3.2b: in /%s a failed cover keeps the card link, its name and the localized fallback", (locale) => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} />, { locale });
    fireEvent.error(document.querySelector("img")!);
    expect(screen.getByText(locale === "en" ? "No photo" : "אין תמונה")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mazda 3 Sport 2019" })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-badge-mark]")).toHaveLength(2);
  });

  it("U3.2b: the compact card keeps its 96x72 slot when its cover fails", () => {
    renderInApp(<CompactCard listing={asCard(liveListing(NOW))} />);
    const image = document.querySelector("img")!;
    const photoSlot = image.parentElement!;
    fireEvent.error(image);
    expect(photoSlot).toHaveClass("h-18", "w-24", "rounded-photo");
    expect(photoSlot).toHaveTextContent("No photo");
  });

  it("U3.2c: card titles use the shared card title style and photo slots the 2px photo radius", () => {
    renderInApp(<ListingCard listing={asCard(endingSoonListing(NOW))} />);
    expect(screen.getByRole("heading", { level: 3 })).toHaveClass("type-card-title");
    expect(screen.getByText("No photo").parentElement).toHaveClass("rounded-photo");
  });
});
