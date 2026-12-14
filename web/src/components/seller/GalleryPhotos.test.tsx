import { act, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalleryReview, GalleryReviewItem, SellerListingDetailOut, UserOut } from "@/lib/api/types";
import { uploadFile } from "@/lib/api/upload";
import { draftListing, LISTING_IDS, SELLER, sellerLiveListing } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { GALLERY_REVIEW_POLLS } from "./useGallery";
import { SellerListingView } from "./SellerListingView";
import { CHECKING_POLL_INTERVAL_MS } from "./useSellerListing";

vi.mock("@/lib/api/upload", () => ({ uploadFile: vi.fn() }));

const NOW = Date.parse("2026-12-14T10:00:00Z");
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const DRAFT = LISTING_IDS.draft;

function photoId(index: number): string {
  return `00000561-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function item(index: number, change: Partial<GalleryReviewItem> = {}): GalleryReviewItem {
  const id = photoId(index);
  return {
    id,
    url: `/api/v1/listings/${DRAFT}/photos/${id}`,
    status: "accepted",
    role: index === 1 ? "reference" : "exterior",
    reasons: [],
    action: "none",
    ...change,
  };
}

function review(items: GalleryReviewItem[], change: Partial<GalleryReview> = {}): GalleryReview {
  const ready = items.length > 0 && items.every(({ status }) => status === "accepted");
  return { revision: "rev-1", order_revision: 0, ready, legacy: false, items, ...change };
}

function draftWith(gallery: GalleryReview | null | undefined): SellerListingDetailOut {
  const listing: SellerListingDetailOut = {
    ...draftListing(NOW),
    photos: gallery ? gallery.items.map(({ id, url }) => ({ id, url })) : draftListing(NOW).photos,
  };
  return gallery === undefined ? listing : { ...listing, gallery_review: gallery };
}

const EIGHT_WITH_ONE_BAD = Array.from({ length: 8 }, (_, index) =>
  index === 5
    ? item(6, { status: "rejected", role: "none", reasons: ["make_conflict"], action: "replace" })
    : item(index + 1),
);

interface Calls {
  method: string;
  url: string;
  body: unknown;
}

interface ApiState {
  listing: SellerListingDetailOut;
  read?: () => Response | Promise<Response> | undefined;
  submit?: () => Response;
  retry?: (body: { revision: string }) => Response;
  order?: (body: { revision: string; order_revision: number; photo_ids: string[] }) => Response;
}

function stubApi(state: ApiState) {
  const calls: Calls[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url.endsWith("/submit")) return state.submit?.() ?? jsonResponse(202, { ...state.listing, status: "checking" });
    if (url.endsWith("/photos/review-retry")) return state.retry!(body);
    if (url.endsWith("/photos/order")) return state.order!(body);
    if (method === "DELETE") return jsonResponse(204);
    return (await state.read?.()) ?? jsonResponse(200, state.listing);
  });
  return calls;
}

interface PendingUpload {
  file: File;
  progress: (fraction: number) => void;
  resolve: (item: unknown) => void;
  reject: (error: unknown) => void;
}

function holdUploads(): PendingUpload[] {
  const pending: PendingUpload[] = [];
  vi.mocked(uploadFile).mockImplementation(
    (_url, file, progress) =>
      new Promise((resolve, reject) => pending.push({ file, progress, resolve: resolve as (item: unknown) => void, reject })),
  );
  return pending;
}

function pngFile(name: string): File {
  return new File(["png"], name, { type: "image/png" });
}

function chooseFiles(label: string, files: File[]) {
  const input = document.querySelector<HTMLInputElement>(`input[type=file][aria-label="${label}"]`);
  if (!input) throw new Error(`no file input "${label}"`);
  fireEvent.change(input, { target: { files } });
}

function photos(): HTMLElement {
  return screen.getByRole("region", { name: "Photos" });
}

function rows(): HTMLElement[] {
  return within(photos()).getAllByTestId("gallery-photo");
}

function submitButton(): HTMLElement {
  return screen.getByRole("button", { name: "Send for checks" });
}

function reads(calls: Calls[]): number {
  return calls.filter(({ method, url }) => method === "GET" && url.endsWith(`/listings/${DRAFT}`)).length;
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

function renderPage(locale: "en" | "he" = "en") {
  return renderInApp(<SellerListingView listingId={DRAFT} />, { user: { ...SELLER_USER, locale }, locale });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("J2.1: every photo's own decision, in the seller's page", () => {
  it("shows each photo's status and localized reason; one bad photo of eight keeps Submit off", async () => {
    const state: ApiState = { listing: draftWith(review(EIGHT_WITH_ONE_BAD)) };
    stubApi(state);
    renderPage();
    await settle();

    expect(rows()).toHaveLength(8);
    expect(rows()[0]).toHaveTextContent("Cover");
    expect(rows()[0]).toHaveTextContent("Passed the photo check");
    expect(rows()[5]).toHaveTextContent("Can’t be used in the gallery");
    expect(rows()[5]).toHaveTextContent("The car in this photo looks like a different make.");
    expect(within(photos()).getByRole("status")).toHaveTextContent("1 photo needs attention before you can send the listing.");
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText("Fix the photos marked here to send the listing.")).toBeInTheDocument();
    // No raw codes or model output reach the page.
    expect(photos()).not.toHaveTextContent("make_conflict");
  });

  it("speaks Hebrew too", async () => {
    stubApi({ listing: draftWith(review(EIGHT_WITH_ONE_BAD)) });
    renderPage("he");
    await settle();
    const region = screen.getByRole("region", { name: "תמונות" });
    expect(within(region).getAllByTestId("gallery-photo")[5]).toHaveTextContent("נראה שהרכב בתמונה הזו מיצרן אחר.");
  });

  it("replaces just the bad photo of eight: removes it first, uploads one file, keeps the other seven and the draft", async () => {
    const state: ApiState = { listing: draftWith(review(EIGHT_WITH_ONE_BAD)) };
    const calls = stubApi(state);
    const uploads = holdUploads();
    renderPage();
    await settle();

    chooseFiles("Replace photo 6", [pngFile("front-left.png")]);
    await settle();
    const deletes = calls.filter(({ method }) => method === "DELETE");
    expect(deletes.map(({ url }) => url)).toEqual([`/api/listing/listings/${DRAFT}/photos/${photoId(6)}`]);
    expect(uploads.map(({ file }) => file.name)).toEqual(["front-left.png"]);
    expect(rows()).toHaveLength(8);
    expect(within(photos()).getByRole("progressbar", { name: "Uploading front-left.png" })).toBeInTheDocument();

    const replaced = [...EIGHT_WITH_ONE_BAD.filter((_, index) => index !== 5), item(9, { status: "queued", role: "none" })];
    state.listing = draftWith(review(replaced, { revision: "rev-2", ready: false }));
    await act(async () => uploads[0].resolve({ ...replaced[7], content_type: "image/png", size_bytes: 3, gallery_review: review(replaced, { revision: "rev-2", ready: false }) }));
    await settle();
    expect(rows()).toHaveLength(8);
    expect(rows()[7]).toHaveTextContent("Waiting for the photo check");
    expect(screen.getByRole("heading", { name: /Kia Picanto 2018/ })).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    const passed = replaced.map((photo, index): GalleryReviewItem => ({ ...photo, status: "accepted", role: index === 0 ? "reference" : "exterior" }));
    state.listing = draftWith(review(passed, { revision: "rev-2" }));
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(within(photos()).getByRole("status")).toHaveTextContent("All photos passed.");
    expect(submitButton()).toBeEnabled();
    expect(calls.filter(({ url }) => url.endsWith("/submit"))).toHaveLength(0);
  });

  it("removing the bad photo instead lets the valid seven proceed", async () => {
    const state: ApiState = { listing: draftWith(review(EIGHT_WITH_ONE_BAD)) };
    stubApi(state);
    renderPage();
    await settle();

    state.listing = draftWith(review(EIGHT_WITH_ONE_BAD.filter((_, index) => index !== 5), { revision: "rev-3" }));
    fireEvent.click(within(rows()[5]).getByRole("button", { name: "Delete Photo 6" }));
    await settle();
    expect(rows()).toHaveLength(7);
    expect(submitButton()).toBeEnabled();
  });

  it("a photo that needs an outside photo says what to add", async () => {
    stubApi({ listing: draftWith(review([item(1, { status: "needs_reference", role: "none", reasons: ["reference_required"], action: "add_reference" })])) });
    renderPage();
    await settle();
    expect(rows()[0]).toHaveTextContent("Needs an outside photo of the car");
    expect(rows()[0]).toHaveTextContent("Add a clear photo of the whole outside of the car.");
    expect(within(photos()).getByRole("button", { name: "Add photos" })).toBeEnabled();
  });
});

describe("J2.4: pending, outage and retry", () => {
  it("polls while photos are being checked, and stops after a bounded number of reads with a way to look again", async () => {
    const state: ApiState = { listing: draftWith(review([item(1, { status: "reviewing", role: "none" })], { ready: false })) };
    const calls = stubApi(state);
    renderPage();
    await settle();
    expect(rows()[0]).toHaveTextContent("Checking this photo");
    expect(within(photos()).getByRole("status")).toHaveTextContent("Checking photos: 0 of 1 done.");
    expect(submitButton()).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS * (GALLERY_REVIEW_POLLS + 5)));
    expect(reads(calls)).toBe(1 + GALLERY_REVIEW_POLLS);
    expect(screen.getByText("The photo check is taking longer than usual.")).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    state.listing = draftWith(review([item(1)]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh photo check" }));
    await settle();
    expect(submitButton()).toBeEnabled();
    expect(calls.filter(({ url }) => url.endsWith("/submit"))).toHaveLength(0);
  });

  it("an outage is recoverable: one retry for the revision, never a silent pass and never a submit", async () => {
    const unavailable = review([item(1, { status: "unavailable", role: "none", action: "retry" })], { ready: false });
    const state: ApiState = { listing: draftWith(unavailable) };
    state.retry = () => {
      const queued = review([item(1, { status: "queued", role: "none" })], { ready: false });
      state.listing = draftWith(queued);
      return jsonResponse(200, queued);
    };
    const calls = stubApi(state);
    renderPage();
    await settle();
    expect(rows()[0]).toHaveTextContent("The check couldn’t run");
    expect(within(photos()).getByRole("status")).toHaveTextContent("The photo check is unavailable right now. Your photos are kept.");
    expect(submitButton()).toBeDisabled();

    const retry = screen.getByRole("button", { name: "Try the photo check again" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await settle();
    const retries = calls.filter(({ url }) => url.endsWith("/photos/review-retry"));
    expect(retries).toHaveLength(1);
    expect(retries[0].body).toEqual({ revision: "rev-1" });
    expect(rows()[0]).toHaveTextContent("Waiting for the photo check");
    expect(submitButton()).toBeDisabled();
    expect(calls.filter(({ url }) => url.endsWith("/submit"))).toHaveLength(0);
  });

  it("a failed refresh after the gallery passed cannot enable Submit", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    stubApi(state);
    renderPage();
    await settle();
    expect(submitButton()).toBeEnabled();

    state.read = () => jsonResponse(503, { status: 503, code: "service_unavailable", request_id: "r-1" });
    await act(async () => {
      fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    });
    await settle();
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText("The latest photo check could not be loaded. Refresh before sending.")).toBeInTheDocument();
  });
});

describe("J2.2: refusals and stale answers", () => {
  it("a 409 submit refusal marks the named photos and keeps Submit off for that revision", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    state.submit = () => jsonResponse(409, { status: 409, code: "photo_replacement_required", request_id: "r-9", photo_ids: [photoId(2)] });
    const calls = stubApi(state);
    renderPage();
    await settle();

    fireEvent.click(submitButton());
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Replace the photos marked here, then send again.");
    expect(rows()[1]).toHaveTextContent("This photo stopped the listing from being sent.");
    expect(reads(calls)).toBe(2);
    // The read still says ready for the same revision: the server's refusal wins.
    expect(submitButton()).toBeDisabled();

    state.listing = draftWith(review([item(1), item(3)], { revision: "rev-2" }));
    await act(async () => {
      fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    });
    await settle();
    expect(submitButton()).toBeEnabled();
  });

  it("an upload answering after the page moved to another draft changes nothing there", async () => {
    const state: ApiState = { listing: draftWith(review([item(1)])) };
    stubApi(state);
    const uploads = holdUploads();
    function TwoDrafts() {
      const [listingId, setListingId] = useState(DRAFT);
      return (
        <>
          <button type="button" onClick={() => setListingId(LISTING_IDS.checkFailed)}>Other draft</button>
          <SellerListingView listingId={listingId} />
        </>
      );
    }
    renderInApp(<TwoDrafts />, { user: SELLER_USER });
    await settle();
    chooseFiles("Add photos", [pngFile("late.png")]);

    const other = { ...draftWith(review([item(4)], { revision: "other" })), id: LISTING_IDS.checkFailed, status: "check_failed" as const };
    state.listing = other;
    fireEvent.click(screen.getByRole("button", { name: "Other draft" }));
    await settle();
    await act(async () => uploads[0].resolve({ ...item(7), content_type: "image/png", size_bytes: 3, gallery_review: review([item(1), item(7)]) }));
    await settle();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveAttribute("data-photo-id", photoId(4));
  });
});

describe("cover and order, by keyboard", () => {
  it("moves a photo with buttons, sends the complete order with both revisions, and keeps focus on it", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2, { role: "detail" }), item(3)])) };
    state.order = (body) => {
      const items = body.photo_ids.map((id) => state.listing.gallery_review!.items.find((photo) => photo.id === id)!);
      const next = review(items, { order_revision: body.order_revision + 1 });
      state.listing = draftWith(next);
      return jsonResponse(200, next);
    };
    const calls = stubApi(state);
    renderPage();
    await settle();

    // A detail cannot become the cover; the first photo cannot move behind it.
    expect(within(rows()[1]).queryByRole("button", { name: "Make cover: photo 2" })).not.toBeInTheDocument();
    expect(within(rows()[0]).getByRole("button", { name: "Move photo 1 later" })).toHaveAttribute("aria-disabled", "true");

    const makeCover = within(rows()[2]).getByRole("button", { name: "Make cover: photo 3" });
    makeCover.focus();
    fireEvent.click(makeCover);
    await settle();
    const orders = calls.filter(({ url }) => url.endsWith("/photos/order"));
    expect(orders).toHaveLength(1);
    expect(orders[0].method).toBe("PUT");
    expect(orders[0].body).toEqual({ revision: "rev-1", order_revision: 0, photo_ids: [photoId(3), photoId(1), photoId(2)] });
    expect(rows().map((row) => row.dataset.photoId)).toEqual([photoId(3), photoId(1), photoId(2)]);
    expect(within(photos()).getByText("Photo moved to position 1 of 3.")).toBeInTheDocument();
    expect(rows()[0]).toContainElement(document.activeElement as HTMLElement);
  });

  it("a stale order is refused once: the page shows the latest gallery and does not retry", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    state.order = () => {
      state.listing = draftWith(review([item(2), item(1)], { order_revision: 4 }));
      return jsonResponse(409, { status: 409, code: "gallery_changed", request_id: "r-2" });
    };
    const calls = stubApi(state);
    renderPage();
    await settle();

    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Move photo 2 earlier" }));
    await settle();
    expect(calls.filter(({ url }) => url.endsWith("/photos/order"))).toHaveLength(1);
    expect(within(photos()).getByRole("alert")).toHaveTextContent("The photos changed in the meantime. The latest version is shown.");
    expect(rows().map((row) => row.dataset.photoId)).toEqual([photoId(2), photoId(1)]);
  });
});

describe("compatibility", () => {
  it("a listing-service without gallery reviews keeps the original photo list and Submit rule", async () => {
    stubApi({ listing: draftWith(undefined) });
    renderPage();
    await settle();
    expect(within(photos()).queryAllByTestId("gallery-photo")).toHaveLength(0);
    expect(within(photos()).getAllByTestId("upload-row")).toHaveLength(1);
    expect(submitButton()).toBeEnabled();
  });

  it("J2.3: a legacy live gallery shows its photos without a checked label, and a proposal says buyers keep the current set", async () => {
    const live = sellerLiveListing(NOW);
    const legacy = { ...live, gallery_review: { revision: "legacy", order_revision: 0, ready: false, legacy: true, items: [] } };
    const state: ApiState = { listing: legacy };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, state.listing));
    renderInApp(<SellerListingView listingId={live.id} />, { user: SELLER_USER });
    await settle();
    const region = photos();
    expect(within(region).getAllByTestId("gallery-photo")).toHaveLength(live.photos.length);
    expect(region).toHaveTextContent("These photos were published before photo checks, so they are not marked as checked.");
    expect(region).not.toHaveTextContent("Passed the photo check");
    expect(screen.queryByRole("button", { name: "Send for checks" })).not.toBeInTheDocument();
  });
});
