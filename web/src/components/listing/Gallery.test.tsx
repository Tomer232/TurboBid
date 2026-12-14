import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { PhotoRef } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { Gallery } from "./Gallery";

function photos(count: number): PhotoRef[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `a0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    url: `/api/v1/listings/l/photos/${index + 1}`,
  }));
}

describe("the gallery's photo-count rules (CP-2)", () => {
  it("spec 025: the band shows up to five photos and All photos shows the full count", () => {
    renderInApp(<Gallery photos={photos(7)} />);
    expect(screen.getAllByRole("img")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "All photos (7)" })).toBeInTheDocument();
  });

  it("spec 025: a partial band keeps the photos in upload order", () => {
    renderInApp(<Gallery photos={photos(3)} />);
    expect(screen.getAllByRole("img").map((image) => image.getAttribute("alt"))).toEqual([
      "Photo 1 of 3",
      "Photo 2 of 3",
      "Photo 3 of 3",
    ]);
    expect(screen.getByRole("button", { name: "All photos (3)" })).toBeInTheDocument();
  });

  it("spec 025: one photo is the cover alone", () => {
    renderInApp(<Gallery photos={photos(1)} />);
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /All photos/ })).toBeNull();
  });

  it("no photo shows the placeholder", () => {
    renderInApp(<Gallery photos={[]} />, { locale: "he" });
    expect(screen.getByText("אין תמונות")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("NFR: only the cover loads with priority; every other photo is lazy", () => {
    renderInApp(<Gallery photos={photos(5)} />);
    const loading = screen.getAllByRole("img").map((image) => image.getAttribute("loading"));
    expect(loading[0]).not.toBe("lazy");
    expect(loading.slice(1)).toEqual(["lazy", "lazy", "lazy", "lazy"]);
  });
});

describe("a photo that fails on the car page (061E U4.2b)", () => {
  function image(name: string): HTMLImageElement {
    return screen.getByRole("img", { name }) as HTMLImageElement;
  }

  // The browser tests tell a 404 apart from a decode failure; both reach the same handler.
  it("a failed cover beside working photos shows the fallback in its place and keeps its button", () => {
    renderInApp(<Gallery photos={photos(3)} />);
    fireEvent.error(image("Photo 1 of 3"));
    expect(screen.queryByRole("img", { name: "Photo 1 of 3" })).toBeNull();
    expect(screen.getByRole("button", { name: "Photo 1 of 3 No photo" })).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it.each([
    ["en", "No photo"],
    ["he", "אין תמונה"],
  ] as const)("%s: when every photo fails each keeps its place with the localized fallback", (locale, fallback) => {
    renderInApp(<Gallery photos={photos(3)} />, { locale });
    for (const failed of screen.getAllByRole("img")) fireEvent.error(failed);
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.getAllByText(fallback)).toHaveLength(3);
  });

  it("the viewer shows the fallback for a photo the band failed, without asking for it again, and still reaches the photos that work", () => {
    renderInApp(<Gallery photos={photos(3)} />);
    fireEvent.error(image("Photo 1 of 3"));
    fireEvent.click(screen.getByRole("button", { name: "All photos (3)" }));
    const viewer = screen.getByRole("dialog");
    expect(within(viewer).getByText("No photo")).toBeInTheDocument();
    expect(viewer.querySelector("img")).toBeNull();
    fireEvent.click(within(viewer).getByRole("button", { name: "Next photo" }));
    expect(viewer.querySelector("img")!.getAttribute("src")).toContain("/photos/2");
  });

  it("a photo that fails in the viewer shows the fallback in the band too", () => {
    renderInApp(<Gallery photos={photos(3)} />);
    fireEvent.click(screen.getByRole("button", { name: "All photos (3)" }));
    fireEvent.error(screen.getByRole("dialog").querySelector("img")!);
    expect(within(screen.getByRole("dialog")).getByText("No photo")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("img", { name: "Photo 1 of 3" })).toBeNull();
  });

  it("a new set of photos after a failure tries the new sources", () => {
    function ChangingGallery() {
      const [shown, setShown] = useState(photos(2));
      const replaced = shown.map((photo) => ({ ...photo, url: `${photo.url}-new` }));
      return (
        <>
          <Gallery photos={shown} />
          <button type="button" onClick={() => setShown(replaced)}>
            New photos
          </button>
        </>
      );
    }
    renderInApp(<ChangingGallery />);
    fireEvent.error(image("Photo 1 of 2"));
    fireEvent.click(screen.getByRole("button", { name: "New photos" }));
    expect(image("Photo 1 of 2").getAttribute("src")).toContain("/photos/1-new");
  });
});
