import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { listingFieldProblems, type ListingFields } from "@/lib/listing-fields";
import { draftListing, PLATES } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { ListingForm } from "./ListingForm";

const VALID: ListingFields = {
  mileage: "86400",
  starting_price: "60000",
  reserve_price: "70000",
  duration: "7d",
  title: "Mazda 3, one owner",
  description: "",
};

function fill(fields: Partial<ListingFields>) {
  const labels: Record<string, string> = {
    mileage: "Current mileage (km)",
    starting_price: "Starting price (NIS)",
    reserve_price: "Reserve price (NIS), optional",
    title: "Title",
  };
  for (const [name, value] of Object.entries({ ...VALID, ...fields })) {
    if (labels[name]) fireEvent.change(screen.getByLabelText(labels[name]), { target: { value } });
  }
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
}

describe("the listing form's limits (AC-21, NF-28)", () => {
  it.each([
    [{ mileage: "-1" }, "mileage", "greater_than_equal"],
    [{ mileage: "1000000" }, "mileage", "less_than_equal"],
    [{ title: "Kia" }, "title", "string_too_short"],
    [{ title: "x".repeat(121) }, "title", "string_too_long"],
    [{ reserve_price: "59999" }, "reserve_price", "reserve_below_start"],
  ] as const)("%o is refused on %s", (change, field, problem) => {
    expect(listingFieldProblems({ ...VALID, ...change })).toEqual({ [field]: problem });
  });

  it("accepts the limits themselves", () => {
    expect(listingFieldProblems({ ...VALID, mileage: "0", title: "x".repeat(5) })).toEqual({});
    expect(listingFieldProblems({ ...VALID, mileage: "999999", title: "x".repeat(120), reserve_price: "60000" })).toEqual({});
    expect(listingFieldProblems({ ...VALID, reserve_price: "" })).toEqual({});
  });
});

describe("the listing form (W-3, AC-21)", () => {
  it("AC-21: rejects mileage, title and reserve outside the limits before sending", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<ListingForm plate={PLATES.ok} />);
    fill({ mileage: "1000000", title: "Kia", reserve_price: "50000" });
    submit();

    expect(screen.getByLabelText("Current mileage (km)")).toHaveAccessibleDescription("This number is too high.");
    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription(/This is too short\./);
    expect(screen.getByLabelText("Reserve price (NIS), optional")).toHaveAccessibleDescription(
      /Must be at least the starting price\./,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the listing with the plate's digits and whole numbers", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, draftListing(Date.now())));
    renderInApp(<ListingForm plate={PLATES.ok} />);
    fill({});
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/listing/listings");
    expect(JSON.parse(String(init?.body))).toEqual({
      plate: PLATES.ok,
      mileage: 86400,
      starting_price: 60000,
      reserve_price: 70000,
      duration: "7d",
      title: "Mazda 3, one owner",
      description: "",
    });
  });

  it("AC-21: a server 422 reserve_below_start is shown on the reserve field", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(422, { status: 422, code: "reserve_below_start", request_id: "r-1" }),
    );
    renderInApp(<ListingForm plate={PLATES.ok} />);
    fill({});
    submit();

    await waitFor(() =>
      expect(screen.getByLabelText("Reserve price (NIS), optional")).toHaveAccessibleDescription(
        /Must be at least the starting price\./,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("AC-21: 409 plate_already_listed shows its sentence", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(409, { status: 409, code: "plate_already_listed", request_id: "r-2" }),
    );
    renderInApp(<ListingForm plate={PLATES.ok} />);
    fill({});
    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This car already has a listing that is being checked or is live.",
    );
  });

  it("UI-5: a 422 validation_error shows each field's message next to its field", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(422, {
        status: 422,
        code: "validation_error",
        request_id: "r-3",
        errors: [{ field: "title", message: "string_too_long" }],
      }),
    );
    renderInApp(<ListingForm plate={PLATES.ok} />);
    fill({});
    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent("Some fields need a change.");
    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription(/This is too long\./);
  });
});
