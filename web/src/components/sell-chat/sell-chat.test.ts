import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { readSavedListing, readSavedPlate, saveFromChat } from "@/components/sell/saved-sell-form";
import type { SellerListingOut } from "@/lib/api/types";
import { asCard, draftListing, GENERATED_TEXT, plateLookup, PLATES, REGISTRY_MILEAGE } from "../../../test/fixtures.mjs";
import { changedFields } from "./OwnListing";
import { useSellChat } from "./useSellChat";

const NOW = Date.parse("2026-12-08T10:00:00Z");

describe("spec 024 SW-10: Save changes sends only what the chat changed", () => {
  const listing = asCard(draftListing(NOW)) as SellerListingOut;

  it("a new mileage alone is the whole request", () => {
    const draft = { plate: listing.plate, mileage: 90000, starting_price: listing.starting_price, duration: listing.duration as "7d" };
    expect(changedFields(listing, draft)).toEqual({ mileage: 90000 });
  });

  it("values the chat has not been given are not sent", () => {
    expect(changedFields(listing, { reserve_price: 99000 })).toEqual({ reserve_price: 99000 });
    expect(changedFields(listing, {})).toEqual({});
  });
});

describe("spec 024 SW-9: Continue in the form fills the sell form's session store", () => {
  beforeEach(() => sessionStorage.clear());

  it("saves the plate with its lookup, the values and the written description, never the written title (059E)", () => {
    const lookup = plateLookup(PLATES.ok);
    saveFromChat(lookup, { plate: PLATES.ok, mileage: 90000, starting_price: 60000, duration: "24h" }, GENERATED_TEXT);

    expect(readSavedPlate()).toEqual({ typed: PLATES.ok, result: lookup });
    expect(readSavedListing(PLATES.ok)).toMatchObject({
      fields: { mileage: "90000", starting_price: "60000", reserve_price: "", duration: "24h", description: GENERATED_TEXT.description },
      generated: GENERATED_TEXT,
    });
    expect(readSavedListing(PLATES.ok)?.fields).not.toHaveProperty("title");
  });

  it("a mileage not given yet starts at the registry's reading, as the form does", () => {
    saveFromChat(plateLookup(PLATES.ok), { plate: PLATES.ok }, null);
    expect(readSavedListing(PLATES.ok)?.fields).toMatchObject({ mileage: String(REGISTRY_MILEAGE.km), duration: "7d" });
  });
});

describe("059E E3: a title answer only updates the draft it was saved for", () => {
  const draft = asCard(draftListing(NOW)) as SellerListingOut;
  const retitledDraft = { ...draft, title: { he: "פיקנטו שמורה", en: "Picanto, one owner" } };

  it("replaces the title of the chat's draft and keeps its newer values", () => {
    const { result } = renderHook(() => useSellChat());
    act(() => result.current.created(draft));
    act(() => result.current.saved({ ...draft, mileage: 91000 }));
    act(() => result.current.retitled(retitledDraft));
    expect(result.current.listing).toEqual({ ...draft, mileage: 91000, title: retitledDraft.title });
  });

  it("is dropped after the chat was reset", () => {
    const { result } = renderHook(() => useSellChat());
    act(() => result.current.created(draft));
    act(() => result.current.reset());
    act(() => result.current.retitled(retitledDraft));
    expect(result.current.listing).toBeNull();
  });

  it("is dropped when another draft is open", () => {
    const other = { ...draft, id: "0b5e7a10-0000-4000-8000-000000000999" };
    const { result } = renderHook(() => useSellChat());
    act(() => result.current.created(other));
    act(() => result.current.retitled(retitledDraft));
    expect(result.current.listing).toEqual(other);
  });
});
