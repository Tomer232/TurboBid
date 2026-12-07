import { screen } from "@testing-library/react";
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

function galleryLayout(): string | undefined {
  return document.querySelector("button")!.parentElement!.dataset.layout;
}

describe("the gallery's photo-count rules (CP-2)", () => {
  it("AC-19: 5 photos or more make the mosaic: 5 cells and All photos with the count", () => {
    renderInApp(<Gallery photos={photos(7)} />);
    expect(galleryLayout()).toBe("mosaic");
    expect(screen.getAllByRole("img")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "All photos (7)" })).toBeInTheDocument();
  });

  it("AC-19: 2 to 4 photos are the cover and a row of thumbnails, every photo shown", () => {
    renderInApp(<Gallery photos={photos(3)} />);
    expect(galleryLayout()).toBe("with-thumbnails");
    expect(screen.getAllByRole("img").map((image) => image.getAttribute("alt"))).toEqual([
      "Photo 1 of 3",
      "Photo 2 of 3",
      "Photo 3 of 3",
    ]);
    expect(screen.queryByRole("button", { name: /All photos/ })).toBeNull();
  });

  it("AC-19: one photo is the cover alone", () => {
    renderInApp(<Gallery photos={photos(1)} />);
    expect(galleryLayout()).toBe("cover-only");
    expect(screen.getAllByRole("img")).toHaveLength(1);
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
