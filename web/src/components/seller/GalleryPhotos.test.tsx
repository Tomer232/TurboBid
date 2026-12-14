import { act, fireEvent, screen, within } from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalleryReview, GalleryReviewItem, SellerListingDetailOut, UserOut } from "@/lib/api/types";
import { ChatListingFiles } from "@/components/sell-chat/ChatListingFiles";
import { ApiError } from "@/lib/api/request";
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderChat(locale: "en" | "he" = "en") {
  return renderInApp(
    <ChatListingFiles listingId={DRAFT} filesRef={createRef()} onDocumentTarget={() => {}} />,
    { user: { ...SELLER_USER, locale }, locale },
  );
}

describe("browser correction 1: Submit waits for a read started after the last photo write", () => {
  it("a deletion keeps Submit off and hides the passed summary until the next owner read answers", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    const held = deferred<Response>();
    let holdNext = false;
    state.read = () => (holdNext ? held.promise : undefined);
    stubApi(state);
    renderPage();
    await settle();
    expect(submitButton()).toBeEnabled();

    holdNext = true;
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Delete Photo 1" }));
    await settle();
    expect(rows()).toHaveLength(1);
    expect(submitButton()).toBeDisabled();
    expect(within(photos()).getByRole("status")).not.toHaveTextContent("All photos passed.");

    const remaining = review([item(2, { status: "needs_reference", role: "none", reasons: ["reference_required"], action: "add_reference" })], { revision: "rev-2", ready: false });
    state.listing = draftWith(remaining);
    await act(async () => held.resolve(jsonResponse(200, state.listing)));
    await settle();
    expect(rows()[0]).toHaveTextContent("Needs an outside photo of the car");
    expect(submitButton()).toBeDisabled();
  });

  it("a document receipt that interrupts the read after a photo removal starts a fresh read; Submit waits for it", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    const held = deferred<Response>();
    let holdNext = false;
    state.read = () => {
      if (!holdNext) return undefined;
      holdNext = false;
      return held.promise;
    };
    const calls = stubApi(state);
    const uploads = holdUploads();
    renderPage();
    await settle();

    holdNext = true;
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    await settle();
    expect(reads(calls)).toBe(2);
    const fresh = deferred<Response>();
    state.read = () => fresh.promise;
    chooseFiles("Add documents", [new File(["%PDF"], "licence.pdf", { type: "application/pdf" })]);
    await settle();
    const receipt = { id: "d0000561-0000-4000-8000-000000000001", original_filename: "licence.pdf", status: "uploaded", check_status: "pending", facts: [] };
    await act(async () => uploads[0].resolve({ ...receipt, content_type: "application/pdf", size_bytes: 4, page_count: null, created_at: new Date(NOW).toISOString() }));
    await settle();
    expect(reads(calls)).toBe(3);
    await act(async () => held.resolve(jsonResponse(200, state.listing)));
    await settle();
    expect(submitButton()).toBeDisabled();
    expect(within(photos()).getByRole("status")).toHaveTextContent("Loading your latest photos");

    state.listing = { ...draftWith(review([item(1)], { revision: "rev-2" })), documents: [receipt as never] };
    await act(async () => fresh.resolve(jsonResponse(200, state.listing)));
    await settle();
    expect(within(photos()).getByRole("status")).toHaveTextContent("All photos passed.");
    expect(submitButton()).toBeEnabled();
    expect(screen.getByText("licence.pdf")).toBeInTheDocument();
    expect(calls.filter(({ method }) => method !== "GET").map(({ method }) => method)).toEqual(["DELETE"]);
  });

  it("an upload whose reply is lost reads the gallery again, shows the stored photos once each and never says it is safe to send again", async () => {
    const state: ApiState = { listing: draftWith(review([item(1)])) };
    const calls = stubApi(state);
    const uploads = holdUploads();
    renderPage();
    await settle();
    expect(submitButton()).toBeEnabled();

    chooseFiles("Add photos", [pngFile("side.png")]);
    await settle();
    expect(submitButton()).toBeDisabled();
    const committed = review([item(1), item(2, { status: "queued", role: "none" })], { revision: "rev-2", ready: false });
    state.listing = draftWith(committed);
    const before = reads(calls);
    await act(async () => uploads[0].reject(new ApiError({ status: 0, code: "network_error", request_id: null })));
    await settle();
    expect(reads(calls)).toBe(before + 1);
    expect(within(photos()).getByRole("status")).not.toHaveTextContent("All photos passed.");
    expect(submitButton()).toBeDisabled();
    expect(within(photos()).getAllByRole("img")).toHaveLength(2);
    expect(photos()).toHaveTextContent("We couldn’t confirm whether this photo was saved.");
    expect(photos()).not.toHaveTextContent("Try again");
    expect(uploads).toHaveLength(1);
  });

  it("a file refused before sending is not a write: nothing is sent and Submit stays as the server left it", async () => {
    const state: ApiState = { listing: draftWith(review([item(1)])) };
    const calls = stubApi(state);
    const uploads = holdUploads();
    renderPage();
    await settle();
    const before = reads(calls);
    chooseFiles("Add photos", [new File(["gif"], "anim.gif", { type: "image/gif" })]);
    await settle();
    expect(uploads).toHaveLength(0);
    expect(reads(calls)).toBe(before);
    expect(photos()).not.toHaveTextContent("We couldn’t confirm whether this photo was saved.");
    expect(submitButton()).toBeEnabled();
  });

  it("with two uploads at once, Submit stays off until both have answered and a later read has", async () => {
    const state: ApiState = { listing: draftWith(review([item(1)])) };
    stubApi(state);
    const uploads = holdUploads();
    renderPage();
    await settle();
    chooseFiles("Add photos", [pngFile("side.png"), pngFile("rear.png")]);
    await settle();
    const first = review([item(1), item(2)], { revision: "rev-2" });
    state.listing = draftWith(first);
    await act(async () => uploads[0].resolve({ ...item(2), content_type: "image/png", size_bytes: 3, gallery_review: first }));
    await settle();
    expect(submitButton()).toBeDisabled();
    const both = review([item(1), item(2), item(3)], { revision: "rev-3" });
    state.listing = draftWith(both);
    await act(async () => uploads[1].resolve({ ...item(3), content_type: "image/png", size_bytes: 3, gallery_review: both }));
    await settle();
    expect(submitButton()).toBeEnabled();
  });
});

describe("browser correction 2: review protection through missing data", () => {
  for (const missing of ["omitted", "null"] as const) {
    it(`a ${missing} gallery_review after the listing entered the review flow is a refresh failure, not the old uploader`, async () => {
      const state: ApiState = { listing: draftWith(review([item(1)])) };
      const calls = stubApi(state);
      const uploads = holdUploads();
      renderPage();
      await settle();
      chooseFiles("Add photos", [pngFile("side.png")]);
      await settle();
      const queued = review([item(1), item(2, { status: "queued", role: "none" })], { revision: "rev-2", ready: false });
      state.listing = draftWith(missing === "null" ? null : undefined);
      await act(async () => uploads[0].resolve({ ...item(2), content_type: "image/png", size_bytes: 3, gallery_review: queued }));
      await settle();
      expect(within(photos()).queryAllByTestId("upload-row")).toHaveLength(0);
      expect(submitButton()).toBeDisabled();
      expect(screen.getByText("The latest photo check could not be loaded. Refresh before sending.")).toBeInTheDocument();

      state.listing = draftWith(review([item(1), item(2)], { revision: "rev-2" }));
      fireEvent.click(screen.getAllByRole("button", { name: "Refresh photo check" })[0]);
      await settle();
      expect(submitButton()).toBeEnabled();
      expect(calls.filter(({ url }) => url.endsWith("/submit"))).toHaveLength(0);
    });
  }

  it("a ready flag with no surviving reference cannot pass the page's own check", async () => {
    stubApi({ listing: draftWith(review([item(1, { role: "exterior" }), item(2)], { ready: true })) });
    renderPage();
    await settle();
    expect(within(photos()).getByRole("status")).not.toHaveTextContent("All photos passed.");
    expect(submitButton()).toBeDisabled();
  });
});

describe("browser correction 3: a resolved refusal clears", () => {
  const unavailable = () => review([item(1, { status: "unavailable", role: "none", action: "retry" }), item(2, { status: "unavailable", role: "none", action: "retry" })], { ready: false });

  it("after 409 photo_review_unavailable, an explicit retry and a confirmed pass on the same revisions clear the error and enable Submit", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    state.submit = () => {
      state.listing = draftWith(unavailable());
      return jsonResponse(409, { status: 409, code: "photo_review_unavailable", request_id: "r-5", photo_ids: [photoId(1), photoId(2)] });
    };
    state.retry = () => {
      const queued = review([item(1, { status: "queued", role: "none" }), item(2, { status: "queued", role: "none" })], { ready: false });
      state.listing = draftWith(review([item(1), item(2)]));
      return jsonResponse(200, queued);
    };
    const calls = stubApi(state);
    renderPage();
    await settle();
    fireEvent.click(submitButton());
    await settle();
    expect(screen.getByText("The photo check is unavailable right now. Try the photo check again.")).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Try the photo check again" }));
    await settle();
    expect(within(photos()).getByRole("status")).toHaveTextContent("All photos passed.");
    expect(screen.queryByText("The photo check is unavailable right now. Try the photo check again.")).not.toBeInTheDocument();
    expect(photos()).not.toHaveTextContent("This photo stopped the listing from being sent.");
    expect(submitButton()).toBeEnabled();
    expect(calls.filter(({ url }) => url.endsWith("/submit"))).toHaveLength(1);
  });

  it("a failed retry keeps the refusal and Submit off", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    state.submit = () => {
      state.listing = draftWith(unavailable());
      return jsonResponse(409, { status: 409, code: "photo_review_unavailable", request_id: "r-6", photo_ids: [photoId(1)] });
    };
    state.retry = () => jsonResponse(503, { status: 503, code: "service_unavailable", request_id: "r-7" });
    stubApi(state);
    renderPage();
    await settle();
    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Try the photo check again" }));
    await settle();
    expect(screen.getByText("The photo check is unavailable right now. Try the photo check again.")).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  it("a replacement refusal with no sign of recovery keeps its message and marks, even when the next reads say ready", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    state.submit = () => jsonResponse(409, { status: 409, code: "photo_replacement_required", request_id: "r-8", photo_ids: [photoId(2)] });
    stubApi(state);
    renderPage();
    await settle();
    fireEvent.click(submitButton());
    await settle();
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS * 3));
    expect(screen.getByRole("alert")).toHaveTextContent("Replace the photos marked here, then send again.");
    expect(rows()[1]).toHaveTextContent("This photo stopped the listing from being sent.");
    expect(submitButton()).toBeDisabled();
  });
});

describe("browser correction 4: losing access drops the private gallery", () => {
  for (const status of [401, 403, 404] as const) {
    it(`a ${status} owner read after a held upload drops every private row, and the late answer cannot bring them back`, async () => {
      const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
      stubApi(state);
      const uploads = holdUploads();
      renderPage();
      await settle();
      chooseFiles("Add photos", [pngFile("side.png"), pngFile("rear.png")]);
      await settle();

      state.read = () => jsonResponse(status, { status, code: status === 404 ? "listing_not_found" : "not_owner", request_id: "r-x" });
      await act(async () => uploads[0].resolve({ ...item(3), content_type: "image/png", size_bytes: 3, gallery_review: review([item(1), item(2), item(3)], { revision: "rev-3" }) }));
      await settle();
      expect(screen.queryByRole("region", { name: "Photos" })).not.toBeInTheDocument();
      expect(screen.queryAllByTestId("gallery-photo")).toHaveLength(0);
      expect(screen.getByText("This listing is not available to the account signed in here. Sign in with the seller’s account, then try again.")).toBeInTheDocument();

      await act(async () => uploads[1].resolve({ ...item(4), content_type: "image/png", size_bytes: 3, gallery_review: review([item(1), item(2), item(4)], { revision: "rev-4" }) }));
      await settle();
      expect(screen.queryAllByTestId("gallery-photo")).toHaveLength(0);
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });
  }

  it("an owner write refused with 404 drops the private gallery too; Try again reads it afresh", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    const calls = stubApi(state);
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: undefined });
      if (method === "DELETE") return jsonResponse(404, { status: 404, code: "listing_not_found", request_id: "r-d" });
      return jsonResponse(200, state.listing);
    });
    renderPage();
    await settle();
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    await settle();
    expect(screen.queryAllByTestId("gallery-photo")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(rows()).toHaveLength(2);
  });

  it("a removal answered 404 photo_not_found only says the photo is gone: the gallery is read again and stays", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    const calls = stubApi(state);
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: undefined });
      if (method === "DELETE") {
        state.listing = draftWith(review([item(1)], { revision: "rev-2" }));
        return jsonResponse(404, { status: 404, code: "photo_not_found", request_id: "r-p" });
      }
      return jsonResponse(200, state.listing);
    });
    renderPage();
    await settle();
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    await settle();
    expect(rows()).toHaveLength(1);
    expect(screen.queryByText("This listing is not available to the account signed in here. Sign in with the seller’s account, then try again.")).not.toBeInTheDocument();
    expect(submitButton()).toBeEnabled();
  });

  it("a public answer to the owner read drops the private rows in the sell chat, in Hebrew", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    stubApi(state);
    const uploads = holdUploads();
    renderChat("he");
    await settle();
    const region = screen.getByRole("region", { name: "תמונות" });
    expect(within(region).getAllByTestId("gallery-photo")).toHaveLength(2);
    chooseFiles("הוספת תמונות", [pngFile("side.png")]);
    await settle();
    const publicListing: Record<string, unknown> = { ...state.listing };
    delete publicListing.status_reason;
    delete publicListing.gallery_review;
    state.read = () => jsonResponse(200, publicListing);
    await act(async () => uploads[0].resolve({ ...item(3), content_type: "image/png", size_bytes: 3, gallery_review: review([item(1), item(2), item(3)]) }));
    await settle();
    expect(screen.queryAllByTestId("gallery-photo")).toHaveLength(0);
    expect(screen.getByText("המודעה הזו לא זמינה לחשבון שמחובר כאן. צריך להתחבר עם החשבון של המוכר ולנסות שוב.")).toBeInTheDocument();
  });

  it("a transient failure keeps the photos and a title being edited, and keeps Submit off", async () => {
    const state: ApiState = { listing: draftWith(review([item(1), item(2)])) };
    stubApi(state);
    renderPage();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const field = screen.getByRole("textbox", { name: "Title in English" });
    fireEvent.change(field, { target: { value: "My own words for the car" } });
    state.read = () => jsonResponse(503, { status: 503, code: "service_unavailable", request_id: "r-t" });
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Delete Photo 2" }));
    await settle();
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Title in English" })).toHaveValue("My own words for the car");
    expect(submitButton()).toBeDisabled();
  });
});
