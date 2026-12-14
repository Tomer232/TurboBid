import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { CarCard, ColourCheck, SellerListingDetailOut, SellerListingDocumentOut, UserOut } from "@/lib/api/types";
import { uploadFile } from "@/lib/api/upload";
import type { Feed } from "@/lib/live/feed";
import {
  audiDisclosureBadges,
  claimsPeriodAction,
  asPublicView,
  asSellerView,
  checkFailedListing,
  checkingListing,
  draftListing,
  endingSoonListing,
  LISTING_IDS,
  mileageNudges,
  SELLER,
  sellerLiveListing,
  serviceGapAction,
} from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SellerListingView } from "./SellerListingView";
import { CHECKING_POLL_INTERVAL_MS } from "./useSellerListing";

vi.mock("@/lib/api/upload", () => ({ uploadFile: vi.fn() }));
// A healthy live feed with no auction activity, so these tests count only document reads.
// LivePrivateViews.test.tsx covers the seller view following its auction's closure.
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  const quietFeed: Feed = {
    subscribe: (_topic, listener) => {
      listener.onStatus?.("live");
      return () => {};
    },
  };
  return { ...actual, liveFeed: () => quietFeed };
});

const NOW = Date.parse("2026-12-05T10:00:00Z");
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };

/** The same listing for a car the registry holds no mileage reading for (spec 022 MU-10). */
function withoutRegistryMileage(listing: SellerListingDetailOut, neverTested = true): SellerListingDetailOut {
  return { ...listing, car: { ...(listing.car as CarCard), last_test_km: null }, needs_odometer_photo: neverTested };
}

interface ApiState {
  listing: SellerListingDetailOut;
  onSubmit?: () => void;
  onRead?: () => Response | Promise<Response> | undefined;
  onDelete?: (id: string) => void;
  onRecheck?: () => Promise<Response>;
}

/** Answers the seller page's calls from `state`, which a test can change between calls. */
function stubApi(state: ApiState) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/submit")) {
      state.onSubmit?.();
      return jsonResponse(202, state.listing);
    }
    if (url.endsWith("/recheck") && state.onRecheck) return state.onRecheck();
    if (init?.method === "DELETE") {
      state.onDelete?.(url.split("/").at(-1)!);
      return jsonResponse(204);
    }
    return state.onRead?.() ?? jsonResponse(200, state.listing);
  });
}

function listingReads(fetchMock: ReturnType<typeof stubApi>, id: string = LISTING_IDS.draft): number {
  return fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(`/listings/${id}`) && !init?.method).length;
}

/** An upload that waits until the test settles it, and reports progress when asked. */
interface PendingUpload {
  url: string;
  file: File;
  progress: (fraction: number) => void;
  resolve: (item: unknown) => void;
  reject: (error: unknown) => void;
}

function holdUploads(): PendingUpload[] {
  const pending: PendingUpload[] = [];
  vi.mocked(uploadFile).mockImplementation(
    (url, file, progress) =>
      new Promise((resolve, reject) => pending.push({ url, file, progress, resolve: resolve as (item: unknown) => void, reject })),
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

function section(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

/** Lets the stubbed API answer and React render, with the clock held still. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

function renderSellerPage(listing: SellerListingDetailOut) {
  return renderInApp(<SellerListingView listingId={listing.id} />, { user: SELLER_USER });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("photos and documents (AC-22, L-11)", () => {
  it("AC-22: three files make three rows with progress; a 413 shows on its row only; delete removes a row", async () => {
    const fetchMock = stubApi({ listing: draftListing(NOW) });
    const uploads = holdUploads();
    renderSellerPage(draftListing(NOW));
    await settle();

    chooseFiles("Add photos", [pngFile("front.png"), pngFile("huge.png"), pngFile("back.png")]);
    const photos = section("Photos");
    expect(within(photos).getAllByTestId("upload-row")).toHaveLength(4);
    expect(within(photos).getAllByRole("progressbar")).toHaveLength(3);
    expect(uploads.map((upload) => upload.url)).toEqual(Array(3).fill(`/api/listing/listings/${LISTING_IDS.draft}/photos`));

    act(() => uploads[0].progress(0.5));
    expect(within(photos).getByRole("progressbar", { name: "Uploading front.png" })).toHaveAttribute("value", "0.5");

    await act(async () => {
      uploads[0].resolve({ id: "p-front", url: `/api/v1/listings/${LISTING_IDS.draft}/photos/p-front` });
      uploads[1].reject(new ApiError({ status: 413, code: "file_too_large", request_id: "r-413" }));
      uploads[2].resolve({ id: "p-back", url: `/api/v1/listings/${LISTING_IDS.draft}/photos/p-back` });
    });
    expect(within(photos).queryAllByRole("progressbar")).toHaveLength(0);
    const [problem] = within(photos).getAllByRole("alert");
    expect(within(photos).getAllByRole("alert")).toHaveLength(1);
    expect(problem).toHaveTextContent("This file is too large.");
    expect(problem.closest("li")).toHaveTextContent("huge.png");

    fireEvent.click(within(photos).getByRole("button", { name: "Delete huge.png" }));
    await settle();
    expect(within(photos).getAllByTestId("upload-row")).toHaveLength(3);

    fireEvent.click(within(photos).getByRole("button", { name: "Delete front.png" }));
    await settle();
    expect(within(photos).getAllByTestId("upload-row")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/listing/listings/${LISTING_IDS.draft}/photos/p-front`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("AC-22, NF-28: a file of a type the server refuses shows its 415 sentence on its row, unsent", async () => {
    stubApi({ listing: draftListing(NOW) });
    const uploads = holdUploads();
    renderSellerPage(draftListing(NOW));
    await settle();

    chooseFiles("Add documents", [new File(["text"], "notes.txt", { type: "text/plain" }), new File(["%PDF"], "licence.pdf", { type: "application/pdf" })]);
    const documents = section("Documents");
    const rows = within(documents).getAllByTestId("upload-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole("alert")).toHaveTextContent("This file type is not accepted.");
    expect(within(rows[1]).queryByRole("alert")).not.toBeInTheDocument();
    expect(uploads.map((upload) => upload.file.name)).toEqual(["licence.pdf"]);
  });

  it("L-11: without a photo the listing cannot be sent for checks", async () => {
    const noPhotos = { ...draftListing(NOW), photos: [] };
    stubApi({ listing: noPhotos });
    renderSellerPage(noPhotos);
    await settle();
    expect(screen.getByText("Add at least one photo to send the listing for checks.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send for checks" })).toBeDisabled();
  });
});

describe("submit and the check (AC-23)", () => {
  it("AC-23: submit sends POST submit, then re-fetches every 3 s while checking and stops when live", async () => {
    const state: ApiState = { listing: draftListing(NOW) };
    state.onSubmit = () => {
      state.listing = { ...draftListing(NOW), status: "checking" };
    };
    const fetchMock = stubApi(state);
    renderSellerPage(state.listing);
    await settle();
    expect(listingReads(fetchMock)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/listing/listings/${LISTING_IDS.draft}/submit`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText("Checking", { selector: "[data-status]" })).toBeInTheDocument();
    expect(listingReads(fetchMock)).toBe(2);

    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(3);
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(4);

    state.listing = { ...sellerLiveListing(NOW), id: LISTING_IDS.draft };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(5);
    expect(screen.getByText("Live", { selector: "[data-status]" })).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(5 * CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(5);
  });

  it("AC-23: polling also stops at check_failed", async () => {
    const state: ApiState = { listing: { ...draftListing(NOW), status: "checking" } };
    const fetchMock = stubApi(state);
    renderSellerPage(state.listing);
    await settle();

    state.listing = { ...checkFailedListing(NOW), id: LISTING_IDS.draft };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(screen.getByText("Check failed", { selector: "[data-status]" })).toBeInTheDocument();
    const reads = listingReads(fetchMock);
    await act(() => vi.advanceTimersByTimeAsync(5 * CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(reads);
  });

  it("a refused submit shows its sentence", async () => {
    const state: ApiState = { listing: draftListing(NOW) };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/submit")
        ? jsonResponse(409, { status: 409, code: "plate_already_listed", request_id: "r-409" })
        : jsonResponse(200, state.listing),
    );
    renderSellerPage(state.listing);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("This car already has a listing that is being checked or is live.");
  });
});

/** The listing service's submit (listings.py): a draft or failed listing is stored as checking
 * before the answer is written; any other status is refused as invalid_transition. */
interface SubmitServer {
  listing: SellerListingDetailOut;
  /** Stored submissions: one listing.created event each. */
  stored: number;
  /** Stores the submit, then the answer never arrives. */
  loseAnswer: boolean;
  /** Owner reads fail with a 500. */
  readsFail: boolean;
  /** Answers held until the test releases them. */
  held: Array<() => void>;
  hold: boolean;
}

function submitServer(listing: SellerListingDetailOut = draftListing(NOW)): SubmitServer {
  return { listing, stored: 0, loseAnswer: false, readsFail: false, held: [], hold: false };
}

function stubSubmitServer(server: SubmitServer) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (!String(input).endsWith("/submit")) {
      return server.readsFail
        ? jsonResponse(500, { status: 500, code: "internal_error", request_id: "r-read" })
        : jsonResponse(200, server.listing);
    }
    const answer = (): Response => {
      if (server.listing.status !== "draft" && server.listing.status !== "check_failed") {
        return jsonResponse(409, { status: 409, code: "invalid_transition", request_id: "r-it" });
      }
      server.listing = { ...server.listing, status: "checking" };
      server.stored += 1;
      if (server.loseAnswer) throw new TypeError("Failed to fetch");
      return jsonResponse(202, server.listing);
    };
    if (server.hold) return new Promise<Response>((resolve) => server.held.push(() => resolve(answer())));
    return answer();
  });
}

function submitCalls(fetchMock: ReturnType<typeof stubSubmitServer>): number {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/submit")).length;
}

const statusPill = () => document.querySelector("[data-status]")?.textContent;

describe("J9: a submit whose outcome the page cannot see", () => {
  it("J9: a stored submit whose answer is lost shows Checking and polls, without sending again", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();

    server.loseAnswer = true;
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Checking");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send for checks" })).toBeNull();
    const reads = listingReads(fetchMock);
    await act(() => vi.advanceTimersByTimeAsync(2 * CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(reads + 2);
    expect(submitCalls(fetchMock)).toBe(1);
    expect(server.stored).toBe(1);
  });

  it("J9: a lost answer whose re-read already finds Check failed shows that result, not the lost answer", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();

    // The submit is stored and its checks fail before the page reads the status again.
    fetchMock.mockImplementationOnce(async () => {
      server.listing = { ...checkFailedListing(NOW), id: LISTING_IDS.draft };
      server.stored += 1;
      throw new TypeError("Failed to fetch");
    });
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Check failed");
    expect(screen.queryByText(/Could not reach TurboBid/)).toBeNull();
    expect(screen.getByRole("button", { name: "Submit again" })).toBeEnabled();
    expect(submitCalls(fetchMock)).toBe(1);
    expect(server.stored).toBe(1);
  });

  it("J9: invalid_transition from a page that still showed Draft reads the status instead of refusing", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();
    // Another tab sent it meanwhile.
    server.listing = { ...server.listing, status: "checking" };

    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Checking");
    expect(screen.queryByText("This listing cannot be sent for checks now.")).toBeNull();
    expect(submitCalls(fetchMock)).toBe(1);
    expect(server.stored).toBe(0);
  });

  it("J9: two clicks before the page re-renders send one submit", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();

    server.hold = true;
    const button = screen.getByRole("button", { name: "Send for checks" });
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => server.held.forEach((release) => release()));
    await settle();

    expect(submitCalls(fetchMock)).toBe(1);
    expect(server.stored).toBe(1);
    expect(statusPill()).toBe("Checking");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("J9: a genuine refusal is shown as it came, with no extra read", async () => {
    const state: ApiState = { listing: draftListing(NOW) };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/submit")
        ? jsonResponse(409, { status: 409, code: "plate_already_listed", request_id: "r-409" })
        : jsonResponse(200, state.listing),
    );
    renderSellerPage(state.listing);
    await settle();
    const reads = listingReads(fetchMock);

    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent("This car already has a listing that is being checked or is live.");
    expect(listingReads(fetchMock)).toBe(reads);
    expect(statusPill()).toBe("Draft");
  });

  it("J9: when the status read fails too, the failure stays and a retry finds the stored submit", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();

    server.loseAnswer = true;
    server.readsFail = true;
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Draft");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    expect(screen.getByRole("button", { name: "Send for checks" })).toBeEnabled();

    server.loseAnswer = false;
    server.readsFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Checking");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submitCalls(fetchMock)).toBe(2);
    expect(server.stored).toBe(1);
  });

  it("J9: a failure before anything was stored keeps Draft and lets the seller send again", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    renderSellerPage(server.listing);
    await settle();

    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Draft");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not reach TurboBid");
    expect(server.stored).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();

    expect(statusPill()).toBe("Checking");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(server.stored).toBe(1);
  });

  it("J9: opening the page again after a lost answer shows Checking and keeps polling", async () => {
    const server = submitServer();
    const fetchMock = stubSubmitServer(server);
    const first = renderSellerPage(server.listing);
    await settle();
    server.loseAnswer = true;
    server.readsFail = true;
    fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
    await settle();
    first.unmount();

    server.readsFail = false;
    renderSellerPage(server.listing);
    await settle();

    expect(statusPill()).toBe("Checking");
    expect(screen.queryByRole("button", { name: "Send for checks" })).toBeNull();
    const reads = listingReads(fetchMock);
    server.listing = { ...sellerLiveListing(NOW), id: LISTING_IDS.draft };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock)).toBe(reads + 1);
    expect(statusPill()).toBe("Live");
    expect(server.stored).toBe(1);
  });
});

describe("the live listing, as its seller sees it (AC-24, C-13, NF-24.a)", () => {
  it("AC-24: shows the two badges as on the listing page, with each reason's sources", async () => {
    stubApi({ listing: sellerLiveListing(NOW) });
    renderSellerPage(sellerLiveListing(NOW));
    await settle();

    const controls = [...document.querySelectorAll<HTMLElement>("[data-badge]")];
    expect(controls.map((control) => control.dataset.badge)).toEqual(["seller", "car"]);
    fireEvent.click(controls[1]);
    const car = document.getElementById("badge-panel-car")!;
    expect(car).toBeVisible();
    expect(car).toHaveTextContent("Ministry of Transport registry, data as of 01/12/2026");
    expect(car).toHaveTextContent("Insurance claims report, page 2");
  });

  it("051c C-13: refreshes until the worker publishes a confirmed missed service", async () => {
    const state: ApiState = { listing: {
      ...sellerLiveListing(NOW),
      badges: audiDisclosureBadges().map((badge) => ({ ...badge, nudges: [] })),
      badge_actions: [{ ...serviceGapAction(), response: "missed_service", allowed_choices: [] }],
      evaluation_revision: 2,
    } };
    const fetchMock = stubApi(state);
    renderSellerPage(state.listing);
    await settle();
    expect(document.getElementById("badge-control-car")).toHaveTextContent("Partial vehicle history");
    const car = state.listing.badges.find((badge) => badge.badge === "car")!;
    car.headline_code = "missed_service";
    car.colour = "yellow";
    car.reasons = [{
      rule_id: "car.missed_service_confirmed", severity: "yellow", level: "colour",
      source_categories: ["seller"], fact_ids: [], params: {},
    }];
    state.listing.evaluation_revision = 3;
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(document.getElementById("badge-control-car")).toHaveTextContent("Seller confirmed a missed service");
    const reads = listingReads(fetchMock, state.listing.id);
    await act(() => vi.advanceTimersByTimeAsync(3 * CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock, state.listing.id)).toBe(reads);
  });

  it("051c, 051e: a listing-service with private actions shows the buyer preview and one list in place of the nudges", async () => {
    const listing = {
      ...sellerLiveListing(NOW),
      badges: audiDisclosureBadges().map((badge) => ({ ...badge, nudges: [] })),
      badge_actions: [claimsPeriodAction()],
      evaluation_revision: 1,
    };
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();

    expect(document.getElementById("badge-control-seller")).toHaveTextContent("Seller disclosure 2 of 3");
    expect(document.getElementById("badge-control-car")).toHaveTextContent("Partial vehicle history");
    expect(screen.queryByRole("region", { name: "Improve your checks" })).not.toBeInTheDocument();
    const actions = section("What you can still add");
    expect(within(actions).getAllByRole("listitem")).toHaveLength(1);
    expect(actions).toHaveTextContent("Missing period: 07/2024 – 07/2026.");
  });

  it("AC-24: each nudge names its document type and has an upload action", async () => {
    stubApi({ listing: sellerLiveListing(NOW) });
    const uploads = holdUploads();
    renderSellerPage(sellerLiveListing(NOW));
    await settle();

    const nudges = within(section("Improve your checks")).getAllByRole("listitem");
    expect(nudges.map((nudge) => nudge.querySelector("p")?.textContent)).toEqual([
      "Add a document of type Garage invoice.",
    ]);
    expect(within(nudges[0]).getByRole("button", { name: "Upload: Garage invoice" })).toBeInTheDocument();

    chooseFiles("Upload: Garage invoice", [new File(["%PDF"], "invoice.pdf", { type: "application/pdf" })]);
    expect(uploads[0].url).toBe(`/api/listing/listings/${LISTING_IDS.live}/documents`);
    expect(within(section("Documents")).getByText("invoice.pdf")).toBeInTheDocument();
  });

  it("AC-24: AC-9 (TB-8): a missing claims report prompts the seller for Har HaBituach", async () => {
    const withoutClaims = asSellerView(endingSoonListing(NOW));
    stubApi({ listing: withoutClaims });
    renderSellerPage(withoutClaims);
    await settle();

    const nudges = within(section("Improve your checks")).getAllByRole("listitem");
    expect(nudges.map((nudge) => nudge.querySelector("p")?.textContent)).toContain(
      "Get the Har HaBituach insurance history report. It covers every insurer for three years.",
    );
  });

  it("NF-24.a: the seller sees file names, unreadable files and unverified facts", async () => {
    stubApi({ listing: sellerLiveListing(NOW) });
    renderSellerPage(sellerLiveListing(NOW));
    await settle();

    const documents = section("Documents");
    expect(within(documents).getByText("rishayon-front.pdf")).toHaveAttribute("dir", "auto");
    expect(documents).toHaveTextContent("Read as: Vehicle licence");
    expect(within(documents).getByText("scan-blurry.jpg").closest("li")).toHaveTextContent("Could not be read");
    expect(within(documents).getByText("לבן").closest("dd")).toHaveTextContent("(not verified)");
    expect(screen.queryByRole("region", { name: "Photos" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See the public page" })).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
  });
});

describe("C-20: internal colour review", () => {
  const pending: ColourCheck = {
    status: "incomplete",
    photo_outcome: "pending",
    photos: { label: null, photo_ids: [] },
    licence: { label: "white", photo_ids: [] },
    registry: { label: "לבן", photo_ids: [] },
    pairs: [],
    official_colour_change: false,
  };
  const clear: ColourCheck = {
    ...pending, status: "clear", photo_outcome: "usable", photos: { label: "white", photo_ids: [] },
  };
  const conflict: ColourCheck = {
    ...clear, status: "discrepancy", photos: { label: "dark blue", photo_ids: [] },
    pairs: [{ sources: ["photos", "registry"], result: "conflict" }],
  };

  for (const locale of ["en", "he"] as const) {
    for (const status of ["live", "closed"] as const) {
      it.each([pending, clear, conflict])(`029 AC-4: ${locale} ${status} shows badges without a $status colour panel`, async (check) => {
        const listing = { ...sellerLiveListing(NOW), status, colour_check: check };
        stubApi({ listing });
        renderInApp(<SellerListingView listingId={listing.id} />, { user: SELLER_USER, locale });
        await settle();

        expect(document.querySelectorAll("[data-badge]")).toHaveLength(2);
        expect(screen.queryByText(/Exterior colour check|בדיקת צבע חיצוני/)).not.toBeInTheDocument();
      });
    }
  }

  it("refreshes the live preview while colour evidence is pending and stops once clear", async () => {
    const state: ApiState = {
      listing: { ...sellerLiveListing(NOW), documents: [], colour_check: pending },
    };
    const fetchMock = stubApi(state);
    renderSellerPage(state.listing);
    await settle();
    const initialReads = listingReads(fetchMock, state.listing.id);

    state.listing = { ...state.listing, colour_check: clear };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock, state.listing.id)).toBe(initialReads + 1);
    await act(() => vi.advanceTimersByTimeAsync(4 * CHECKING_POLL_INTERVAL_MS));
    expect(listingReads(fetchMock, state.listing.id)).toBe(initialReads + 1);
  });
});

describe("live document checks (D-1, D-4, D-15, NF-24.a)", () => {
  const reading = () => ({
    ...sellerLiveListing(NOW).documents[0], original_filename: "new-licence.pdf", id: "d-new",
    check_status: "done" as const, check_attempt: 1, check_failure: null, prior_result: false,
  });

  function receipt(): SellerListingDocumentOut {
    return { ...reading(), status: "uploaded", document_type: null, facts: [], check_status: "pending" };
  }

  const status = (name: string) => within(section("Documents")).getByRole("status", { name });
  const poll = (count = 1) => act(() => vi.advanceTimersByTimeAsync(count * CHECKING_POLL_INTERVAL_MS));

  it("D-1, NF-24.a: merges a reading ready on the first owner read and keeps unrelated uploads and errors", async () => {
    const listing = { ...sellerLiveListing(NOW), documents: [] };
    const state: ApiState = { listing };
    const fetchMock = stubApi(state);
    const uploads = holdUploads();
    renderSellerPage(listing);
    await settle();

    chooseFiles("Add documents", [pngFile("duplicate.png"), pngFile("still-sending.png"), pngFile("new-licence.pdf")]);
    expect(status("new-licence.pdf")).toHaveTextContent("Uploading file");
    state.listing = {
      ...listing,
      documents: [reading()],
      badges: listing.badges.map((badge) => badge.badge === "seller" ? { ...badge, colour: "yellow" } : badge),
    };
    await act(async () => {
      uploads[0].reject(new ApiError({ status: 409, code: "duplicate_document", request_id: null }));
      uploads[2].resolve(receipt());
    });

    expect(status("new-licence.pdf")).toHaveTextContent("Read as: Vehicle licence");
    expect(within(section("Documents")).getAllByText("new-licence.pdf")).toHaveLength(1);
    expect(within(section("Documents")).getByRole("alert")).toHaveTextContent("This file is already on the listing.");
    expect(screen.getByRole("progressbar", { name: "Uploading still-sending.png" })).toBeInTheDocument();
    expect(document.querySelector('[data-badge="seller"] [data-segment="basics"]')).toHaveClass("text-seller");
    const reads = listingReads(fetchMock, listing.id);
    await poll(3);
    expect(listingReads(fetchMock, listing.id)).toBe(reads);
  });

  it("D-1, NF-24.a: resumes on open, keeps rows during a failed poll and shows the eventual wrong-vehicle result", async () => {
    const state: ApiState = { listing: { ...sellerLiveListing(NOW), documents: [receipt()] } };
    const fetchMock = stubApi(state);
    renderSellerPage(state.listing);
    await settle();
    expect(status("new-licence.pdf")).toHaveTextContent("File saved. Waiting to be checked.");

    state.onRead = () => jsonResponse(503, { status: 503, code: "internal_error", request_id: null });
    await poll();
    expect(status("new-licence.pdf")).toHaveTextContent("Waiting to be checked");
    expect(screen.getByText(/latest check status could not be loaded/)).toBeVisible();

    state.onRead = undefined;
    state.listing.documents = [{ ...receipt(), check_status: "reading" }];
    fireEvent.click(screen.getByRole("button", { name: "Refresh checks" }));
    await settle();
    expect(status("new-licence.pdf")).toHaveTextContent("Checking the document");
    expect(screen.queryByText(/latest check status could not be loaded/)).not.toBeInTheDocument();
    await poll(10);
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument();

    state.listing.documents = [{ ...receipt(), status: "other_car", check_status: "done" }];
    await poll();
    expect(status("new-licence.pdf")).toHaveTextContent("This document is about another car. Add a document for this car.");
    expect(screen.queryByText(/taking longer than usual/)).not.toBeInTheDocument();
    const reads = listingReads(fetchMock, state.listing.id);
    await poll(3);
    expect(listingReads(fetchMock, state.listing.id)).toBe(reads);
  });

  it("D-4: posts a single recheck while the request is open and retains a labeled result after failure", async () => {
    const listing = { ...sellerLiveListing(NOW), documents: [reading()] };
    let accept: (response: Response) => void = () => undefined;
    const onRecheck = vi.fn(() => new Promise<Response>((resolve) => { accept = resolve; }));
    const state: ApiState = { listing, onRecheck };
    const fetchMock = stubApi(state);
    renderSellerPage(listing);
    await settle();

    const action = screen.getByRole("button", { name: "Check again: new-licence.pdf" });
    fireEvent.click(action);
    fireEvent.click(action);
    expect(action).toBeDisabled();
    expect(onRecheck).toHaveBeenCalledTimes(1);
    const job = { ...reading(), check_attempt: 2, check_status: "pending" as const, prior_result: true };
    state.listing.documents = [job];
    await act(async () => accept(jsonResponse(202, job)));
    expect(status("new-licence.pdf")).toHaveTextContent("Waiting to be checked");
    expect(section("Documents")).toHaveTextContent("Previous result: Vehicle licence");

    state.listing.documents = [{ ...job, check_status: "failed", check_failure: "service_failure" }];
    await poll();
    expect(status("new-licence.pdf")).toHaveTextContent("The check could not finish.");
    expect(section("Documents")).toHaveTextContent("Previous result: Vehicle licence");
    expect(section("Documents")).toHaveTextContent("(verified)");
    fireEvent.click(screen.getByRole("button", { name: "Retry check: new-licence.pdf" }));
    const finished = { ...reading(), check_attempt: 3 };
    state.listing.documents = [finished];
    await act(async () => accept(jsonResponse(202, { ...job, check_attempt: 3 })));
    expect(status("new-licence.pdf")).toHaveTextContent("Read as: Vehicle licence");
    expect(section("Documents")).not.toHaveTextContent("Previous result");
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/listing/listings/${listing.id}/documents/d-new/recheck`, expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText("Live", { selector: "[data-status]" })).toBeInTheDocument();
  });

  it("D-15: a poll started before removal cannot bring the deleted row back", async () => {
    const listing = { ...sellerLiveListing(NOW), documents: [receipt()] };
    const state: ApiState = { listing, onDelete: () => { state.listing = { ...listing, documents: [] }; } };
    stubApi(state);
    renderSellerPage(listing);
    await settle();

    let returnOldSnapshot: (response: Response) => void = () => undefined;
    state.onRead = () => new Promise((resolve) => { returnOldSnapshot = resolve; });
    await poll();
    state.onRead = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Delete new-licence.pdf" }));
    await settle();
    await act(async () => returnOldSnapshot(jsonResponse(200, listing)));
    expect(section("Documents")).not.toHaveTextContent("new-licence.pdf");
  });

  it("D-4: closed listings show saved results without exposing write actions", async () => {
    const listing = { ...sellerLiveListing(NOW), status: "closed" as const, documents: [reading()] };
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();
    expect(status("new-licence.pdf")).toHaveTextContent("Read as: Vehicle licence");
    expect(within(section("Documents")).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("a draft says it is a draft (spec 021 W-12, WS-6)", () => {
  function checklistRows(): string[] {
    const strip = screen.getByRole("region", { name: "Your listing is saved as a draft" });
    return within(within(strip).getByRole("list")).getAllByRole("listitem").map((item) => item.textContent ?? "");
  }

  it("AC-27: a draft with no photo shows the strip and the checklist with the photo open; an upload ticks it", async () => {
    const noPhotos = { ...draftListing(NOW), photos: [] };
    stubApi({ listing: noPhotos });
    const uploads = holdUploads();
    renderSellerPage(noPhotos);
    await settle();

    expect(screen.getByRole("region", { name: "Your listing is saved as a draft" })).toHaveTextContent("Buyers cannot see it yet.");
    expect(checklistRows()).toEqual(["At least one photo (To do)Required", "Send for checks (To do)"]);

    chooseFiles("Add photos", [pngFile("front.png")]);
    await act(async () => uploads[0].resolve({ id: "p-front", url: `/api/v1/listings/${LISTING_IDS.draft}/photos/p-front` }));
    expect(checklistRows()[0]).toBe("At least one photo (Done)Required");
  });

  it("AC-27, spec 022 MU-12: a draft with no registry mileage also lists the odometer photo, as recommended", async () => {
    const neverTested = withoutRegistryMileage(draftListing(NOW));
    stubApi({ listing: neverTested });
    renderSellerPage(neverTested);
    await settle();

    expect(checklistRows()).toEqual([
      "At least one photo (Done)Required",
      "A photo of the odometer, under Documents: without it the Seller badge is yellow at best (To do)Recommended",
      "Send for checks (To do)",
    ]);
  });

  it("WS-6: a failed check keeps the strip, with the reason in it", async () => {
    stubApi({ listing: checkFailedListing(NOW) });
    renderSellerPage(checkFailedListing(NOW));
    await settle();

    const strip = screen.getByRole("region", { name: "Your listing is not published" });
    expect(strip).toHaveTextContent("Buyers cannot see it yet.");
    expect(within(strip).getByRole("alert")).toHaveTextContent("The vehicle licence does not match the registry.");
  });

  it("WS-6: a live listing has no strip", async () => {
    stubApi({ listing: sellerLiveListing(NOW) });
    renderSellerPage(sellerLiveListing(NOW));
    await settle();
    expect(screen.queryByRole("region", { name: /saved as a draft|not published/ })).not.toBeInTheDocument();
  });

  it("WS-7: the title is the page language's one", async () => {
    stubApi({ listing: draftListing(NOW) });
    renderInApp(<SellerListingView listingId={LISTING_IDS.draft} />, { user: SELLER_USER, locale: "he" });
    await settle();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("קיה פיקנטו 2018, רכב עירוני");
    expect(screen.getByRole("region", { name: "המודעה נשמרה כטיוטה" })).toHaveTextContent("קונים עוד לא רואים אותה.");
  });
});

describe("a failed check (AC-25)", () => {
  it.each([
    { locale: "en", message: "This licence is for car 7654321." },
    { locale: "he", message: "הרישיון הזה של רכב 7654321." },
  ] as const)("041 WC-3 / AC-3: a rejected licence shows its plate in $locale", async ({ locale, message }) => {
    const base = checkFailedListing(NOW);
    const document: SellerListingDocumentOut = {
      ...base.documents[0],
      status: "other_car",
      licence_issue: { code: "licence_mismatch", plate: "7654321" },
    };
    const listing = { ...base, documents: [document] };
    stubApi({ listing });
    renderInApp(<SellerListingView listingId={listing.id} />, { user: SELLER_USER, locale });
    await settle();

    const status = screen.getByRole("status", { name: document.original_filename });
    expect(status).toHaveTextContent(message);
    expect(within(status).getByText("7654321")).toHaveAttribute("dir", "ltr");
    expect(status.closest("li")).not.toHaveTextContent(/\(verified\)|\(אומת\)/);
  });

  it.each([
    { locale: "en", card: "We couldn’t confirm the plate or VIN on this licence.", retry: "Upload a clearer copy or delete the licence, then submit again." },
    { locale: "he", card: "לא הצלחנו לאמת את מספר הרכב או את מספר השלדה ברישיון הזה.", retry: "צריך להעלות עותק ברור יותר או למחוק את הרישיון, ואז לשלוח שוב." },
  ] as const)("041 WC-1 / AC-1: an unconfirmed licence shows the card and retry reason in $locale", async ({ locale, card, retry }) => {
    const base = checkFailedListing(NOW);
    const document: SellerListingDocumentOut = {
      ...base.documents[0],
      status: "unreadable",
      licence_issue: { code: "licence_unconfirmed", plate: null },
      facts: [],
    };
    const listing = {
      ...base,
      status_reason: { code: "licence_unconfirmed", message: "", details: { fields: [] } },
      documents: [document],
    };
    stubApi({ listing });
    renderInApp(<SellerListingView listingId={listing.id} />, { user: SELLER_USER, locale });
    await settle();

    expect(screen.getByRole("status", { name: document.original_filename })).toHaveTextContent(card);
    expect(screen.getByRole("alert")).toHaveTextContent(retry);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("AC-25: licence_mismatch shows both values of each differing field side by side, and submit again", async () => {
    stubApi({ listing: checkFailedListing(NOW) });
    renderSellerPage(checkFailedListing(NOW));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent("The vehicle licence does not match the registry.");
    const rows = within(screen.getByRole("table", { name: "What differs" })).getAllByRole("row");
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ["Detail", "Registry", "Your licence"],
      ["Plate", "7712345", "7712354"],
      ["VIN", "KNAB0000000000003", "KNAB0000000000008"],
    ]);
    expect(within(rows[1]).getByText("7712354")).toHaveAttribute("dir", "ltr");
    expect(screen.getByRole("button", { name: "Submit again" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Documents" })).toHaveTextContent("licence-other-car.pdf");
  });

  it.each([
    ["ai_unavailable", "The document reader is not available right now."],
    ["internal_error", "Something went wrong on our side during the check."],
  ])("AC-25: %s shows its sentence and the retry", async (code, sentence) => {
    const listing = { ...checkFailedListing(NOW), status_reason: { code, message: "", details: {} } };
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit again" })).toBeEnabled();
  });
});

describe("a car with no registry mileage (spec 022 MU-10, MU-11; spec 019 ME-13)", () => {
  const neverTestedDraft = (): SellerListingDetailOut => withoutRegistryMileage(draftListing(NOW));

  function mileageFailed(): SellerListingDetailOut {
    return {
      ...withoutRegistryMileage(checkFailedListing(NOW)),
      status_reason: { code: "mileage_evidence_missing", message: "", details: {} },
      documents: [{ ...sellerLiveListing(NOW).documents.at(-1)!, check_status: "done" }],
    };
  }

  it("MU-10: a never-tested car's draft shows the reworded warning above the documents area", async () => {
    stubApi({ listing: neverTestedDraft() });
    renderSellerPage(neverTestedDraft());
    await settle();

    const warning = screen.getByRole("note");
    expect(warning).toHaveTextContent("The registry has no mileage for this car");
    expect(warning).toHaveTextContent("The listing can go live without proof");
    expect(warning).toHaveTextContent("within seven days of submission");
    expect(warning).not.toHaveTextContent("To publish");
    expect(warning.compareDocumentPosition(section("Documents")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send for checks" })).toBeEnabled();
  });

  it("MU-10: a car with no mileage row at all, not marked never-tested, shows the warning too", async () => {
    const listing = withoutRegistryMileage(draftListing(NOW), false);
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();
    expect(screen.getByRole("note")).toHaveTextContent("The registry has no mileage for this car");
  });

  it("MU-10: a draft of a car the registry has a mileage for shows no warning", async () => {
    stubApi({ listing: draftListing(NOW) });
    renderSellerPage(draftListing(NOW));
    await settle();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("MU-10: a car with no registry mileage whose check failed for another reason keeps the warning", async () => {
    const listing = withoutRegistryMileage(checkFailedListing(NOW));
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();
    expect(screen.getByRole("note")).toHaveTextContent("The registry has no mileage for this car");
  });

  it("spec 022 AC-14: mileage_evidence_missing shows its sentence, the upload area and submit again", async () => {
    stubApi({ listing: mileageFailed() });
    const uploads = holdUploads();
    renderSellerPage(mileageFailed());
    await settle();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "The registry has no mileage for this car, and no document of the listing showed an odometer reading.",
    );
    expect(alert).toHaveTextContent("Upload a photo of the dashboard showing the odometer, then submit again.");
    // The failure sentence says it already; the warning is not shown twice.
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    // ME-12: an unreadable file says why on its own row; the sentence does not repeat it.
    const documents = section("Documents");
    expect(within(documents).getByText("scan-blurry.jpg").closest("li")).toHaveTextContent("Could not be read");
    expect(alert).not.toHaveTextContent("Could not be read");

    chooseFiles("Add documents", [pngFile("dashboard.png")]);
    expect(uploads[0].url).toBe(`/api/listing/listings/${LISTING_IDS.checkFailed}/documents`);
    await act(async () => uploads[0].resolve({ id: "d-dashboard", original_filename: "dashboard.png", status: "uploaded" }));
    expect(screen.getByRole("button", { name: "Submit again" })).toBeEnabled();
  });

  it("spec 022 AC-14: in Hebrew, mileage_evidence_missing has its Hebrew sentence", async () => {
    stubApi({ listing: mileageFailed() });
    renderInApp(<SellerListingView listingId={LISTING_IDS.checkFailed} />, { user: SELLER_USER, locale: "he" });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "במאגר משרד התחבורה אין קילומטראז׳ לרכב הזה, ובאף מסמך של המודעה לא נמצאה קריאה של מד הקילומטרים.",
    );
    expect(screen.getByRole("button", { name: "שליחה מחדש" })).toBeEnabled();
  });

  it("AC-16: a live listing with mileage nudges offers a dated odometer photo under Mileage", async () => {
    const listing = { ...sellerLiveListing(NOW), mileage_label: "seller_reported" as const, mileage_nudges: mileageNudges("seller_reported") };
    stubApi({ listing });
    const uploads = holdUploads();
    renderSellerPage(listing);
    await settle();

    const nudges = section("Improve your checks");
    const mileage = within(nudges).getByRole("region", { name: "Mileage" });
    const items = within(mileage).getAllByRole("listitem");
    expect(items.map((item) => item.querySelector("p")?.textContent)).toEqual([
      "Your mileage is shown as reported by you. A document of type Odometer photo would confirm it.",
    ]);
    expect(within(items[0]).getByRole("button", { name: "Upload: Odometer photo" })).toBeInTheDocument();
    // The badge nudges stay as they were, above the mileage ones.
    expect(nudges).toHaveTextContent("Add a document of type Garage invoice.");

    chooseFiles("Upload: Odometer photo", [new File(["photo"], "dash.jpg", { type: "image/jpeg" })]);
    expect(uploads[0].url).toBe(`/api/listing/listings/${LISTING_IDS.live}/documents`);
    expect(within(section("Documents")).getByText("dash.jpg")).toBeInTheDocument();
  });

  it("AC-16: a live listing whose mileage is confirmed has no Mileage nudges", async () => {
    stubApi({ listing: sellerLiveListing(NOW) });
    renderSellerPage(sellerLiveListing(NOW));
    await settle();
    expect(screen.queryByRole("region", { name: "Mileage" })).not.toBeInTheDocument();
  });

  it("AC-16: a live listing with only mileage nudges still shows the nudges section", async () => {
    const listing = {
      ...sellerLiveListing(NOW),
      badges: sellerLiveListing(NOW).badges.map((badge) => ({ ...badge, nudges: [] })),
      mileage_label: "seller_reported" as const,
      mileage_nudges: mileageNudges("seller_reported"),
    };
    stubApi({ listing });
    renderSellerPage(listing);
    await settle();
    expect(within(section("Improve your checks")).getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("check progress (AC-8, CP-4, C-15)", () => {
  /** Each document row of the progress list: its check status and its text. */
  function progressRows() {
    return within(section("Documents in this check"))
      .getAllByRole("listitem")
      .map((row) => [row.getAttribute("data-check-status"), row.textContent]);
  }

  it("AC-8: while checking, each document shows its file name, its type once known, and its status in words", async () => {
    stubApi({ listing: checkingListing(NOW) });
    renderSellerPage(checkingListing(NOW));
    await settle();

    expect(progressRows()).toEqual([
      ["done", "rishayon.pdf (Vehicle licence)Read"],
      ["reading", "bituach.pdfBeing read now"],
      ["pending", "shiabud.pdfWaiting to be read"],
      ["failed", "photo-dark.jpgCould not be read"],
    ]);
    // An icon supports each status word; it never replaces it.
    for (const row of within(section("Documents in this check")).getAllByRole("listitem")) {
      expect(row.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it("AC-8: in Hebrew, the same statuses in Hebrew words", async () => {
    stubApi({ listing: checkingListing(NOW) });
    renderInApp(<SellerListingView listingId={LISTING_IDS.checking} />, { user: SELLER_USER, locale: "he" });
    await settle();

    const rows = within(screen.getByRole("region", { name: "המסמכים בבדיקה הזו" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "rishayon.pdf (רישיון רכב)נקרא",
      "bituach.pdfנקרא עכשיו",
      "shiabud.pdfממתין לקריאה",
      "photo-dark.jpgלא ניתן היה לקרוא",
    ]);
  });

  it("CP-4: the page's poll moves each status along, then the badges replace the list once live", async () => {
    const state: ApiState = { listing: checkingListing(NOW) };
    stubApi(state);
    renderSellerPage(state.listing);
    await settle();

    state.listing = {
      ...state.listing,
      documents: state.listing.documents.map((document) => ({ ...document, check_status: "done" as const })),
    };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(progressRows().map(([status]) => status)).toEqual(["done", "done", "done", "done"]);

    state.listing = { ...sellerLiveListing(NOW), id: LISTING_IDS.checking };
    await act(() => vi.advanceTimersByTimeAsync(CHECKING_POLL_INTERVAL_MS));
    expect(screen.queryByRole("region", { name: "Documents in this check" })).not.toBeInTheDocument();
    expect(section("Checks")).toBeInTheDocument();
  });

  it("CP-4: documents without a check status (listing-service before 016a) add nothing to the page", async () => {
    const listing = checkingListing(NOW);
    const withoutStatus = {
      ...listing,
      documents: listing.documents.map((document) => ({ ...document, check_status: undefined })),
    };
    stubApi({ listing: withoutStatus });
    renderSellerPage(withoutStatus);
    await settle();

    expect(screen.getByRole("status")).toHaveTextContent("The documents are being checked");
    expect(screen.queryByRole("region", { name: "Documents in this check" })).not.toBeInTheDocument();
  });
});

describe("who may see the seller page (061F U5.5, SR15)", () => {
  const BUYER: UserOut = { id: "someone-else", display_name: "Avi Buyer", locale: "en" };

  function expectUnavailable() {
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Back to all cars" })).toHaveAttribute("href", "/en");
    expect(screen.queryByText(/seller/i)).toBeNull();
  }

  it("someone else's live listing reads as unavailable, with no ownership clue", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, asPublicView(sellerLiveListing(NOW))));
    renderInApp(<SellerListingView listingId={LISTING_IDS.live} />, { user: BUYER });
    await settle();
    expectUnavailable();
  });

  it.each([
    [404, "listing_not_found"],
    [403, "not_owner"],
  ])("a %i %s reads the same as someone else's listing", async (status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(status, { status, code, request_id: null }));
    renderInApp(<SellerListingView listingId={LISTING_IDS.draft} />, { user: BUYER });
    await settle();
    expectUnavailable();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a service failure offers Try again, which reads the listing again", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(500, { status: 500, code: "internal_error", request_id: null }))
      .mockResolvedValue(jsonResponse(200, draftListing(NOW)));
    renderSellerPage(draftListing(NOW));
    await settle();
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(listingReads(fetchMock)).toBe(2);
    expect(screen.queryByRole("heading", { name: "Something went wrong" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/./);
  });
});
