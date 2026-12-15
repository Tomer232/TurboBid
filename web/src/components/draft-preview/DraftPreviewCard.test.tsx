import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CarCard, DraftFileOut } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { DraftPreviewCard, PublishButton } from "./DraftPreviewCard";
import { draftPreview, type CardTerms } from "./preview-card";

// One car for every section of the card, as in the design's example.
const CAR = {
  make_he: "מאזדה",
  make_en: "Mazda",
  model_he: "מאזדה CX-5",
  commercial_name: "CX-5",
  trim: "Premium",
  year: 2019,
  owner_type: "private",
  owner_count: 1,
  specs: {
    gearbox: "automatic",
    horsepower: 190,
    sunroof: true,
    drivetrain: "four_wheel",
    safety_systems: ["adaptive_cruise_control", "blind_spot_detection", "reverse_camera", "abs"],
  },
} as unknown as CarCard;

const PHOTOS: DraftFileOut[] = [1, 2, 3].map((position) => ({
  id: `f${position}`,
  purpose: "gallery",
  status: "accepted",
  position,
  original_filename: `${position}.jpg`,
  role: "exterior",
}));

function renderCard(locale: "en" | "he", terms: CardTerms = { mileage: 81000, starting_price: 45000, duration: "7d" }) {
  const card = draftPreview({ car: CAR, terms, files: PHOTOS, mileageSource: "typed", emphasis: [], unsavedWork: false, filesSettled: true });
  const onPublish = vi.fn();
  renderInApp(<DraftPreviewCard card={card} draftId="d1" footer={<PublishButton disabled={false} onPublish={onPublish} />} />, { locale });
  return { onPublish };
}

describe("065E seller draft card", () => {
  it("shows one photo with its count, the title, the price once, five feature bubbles and one Publish", () => {
    renderCard("en");
    const card = screen.getByRole("article", { name: "Mazda CX-5 Premium 2019" });
    expect(within(card).getAllByRole("img")).toHaveLength(1);
    expect(within(card).getByText("1/3")).toBeTruthy();
    expect(within(card).getAllByText("₪45,000")).toHaveLength(1);
    expect(within(within(card).getByRole("list", { name: /Features/u })).getAllByRole("listitem")).toHaveLength(5);
    expect(within(card).getAllByRole("button")).toHaveLength(1);
    expect(within(card).getByRole("button", { name: "Publish" })).toBeTruthy();
    expect(within(card).getByText("First owner")).toBeTruthy();
    expect(within(card).getByText("Seller: not checked yet")).toBeTruthy();
    expect(within(card).queryByText(/reserve/iu)).toBeNull();
  });

  it("shows the seller's own reserve for approval only when set", () => {
    renderCard("en", { mileage: 81000, starting_price: 45000, reserve_price: 50000, duration: "7d" });
    expect(screen.getByText(/Your reserve/u).textContent).toContain("50,000");
  });

  it("speaks Hebrew with the same parts", () => {
    renderCard("he");
    const card = screen.getByRole("article", { name: "מאזדה CX-5 Premium 2019" });
    expect(within(card).getByRole("button", { name: "פרסום למכירה" })).toBeTruthy();
    expect(within(card).getByText("1/3")).toBeTruthy();
  });
});
