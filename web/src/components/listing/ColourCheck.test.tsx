import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { ColourCheck as Evidence } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { ColourCheck } from "./ColourCheck";

const evidence: Evidence = {
  status: "discrepancy",
  photo_outcome: "usable",
  photos: { label: "dark blue", photo_ids: ["reference"] },
  licence: { label: "כחול", photo_ids: [] },
  registry: { label: "כחול בהיר", photo_ids: [] },
  pairs: [
    { sources: ["photos", "licence"], result: "compatible" },
    { sources: ["photos", "registry"], result: "conflict" },
    { sources: ["licence", "registry"], result: "compatible" },
  ],
  official_colour_change: false,
};

it("names the conflicting sources and keeps their raw labels and supporting photo", () => {
  const photos = [
    { id: "other", url: "/api/v1/listings/example/photos/other" },
    { id: "reference", url: "/api/v1/listings/example/photos/reference" },
  ];
  renderInApp(<ColourCheck check={evidence} photos={photos} />);
  expect(screen.getByRole("status")).toHaveTextContent("Colour discrepancy");
  expect(screen.getByText("Exterior photos (dark blue) and Transport registry (כחול בהיר) disagree.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Photo 2" })).toHaveAttribute(
    "href", "/api/listing/listings/example/photos/reference",
  );
  expect(screen.queryByRole("link", { name: "Photo 1" })).not.toBeInTheDocument();
});

it("shows insufficient light and an incomplete check in Hebrew", () => {
  const incomplete: Evidence = {
    ...evidence,
    status: "incomplete",
    photo_outcome: "insufficient_light",
    photos: { label: null, photo_ids: [] },
    pairs: [],
  };
  renderInApp(<ColourCheck check={incomplete} photos={[]} />, { locale: "he" });
  expect(screen.getByRole("status")).toHaveTextContent("בדיקת הצבע חלקית");
  expect(screen.getByText("התאורה לא אפשרה לזהות את צבע המרכב באופן מהימן.")).toBeVisible();
});
