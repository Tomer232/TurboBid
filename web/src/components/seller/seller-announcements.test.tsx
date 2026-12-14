import { act, fireEvent, screen, within } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAnnouncements } from "@/components/announcements/AnnouncementsProvider";
import {
  KIA,
  MAZDA,
  advance,
  createHarness,
  published,
  recentBody,
  renderAnnouncements,
  sendLive,
  streamReady,
  type Harness,
} from "@/components/announcements/testkit";
import { ChatListingFiles } from "@/components/sell-chat/ChatListingFiles";
import { SaveChanges } from "@/components/sell-chat/OwnListing";
import type { SellerListingDetailOut, SellerListingOut, UserOut } from "@/lib/api/types";
import { uploadFile } from "@/lib/api/upload";
import { LISTING_IDS, SELLER, asCard, draftListing, serviceGapAction } from "../../../test/fixtures.mjs";
import { MESSAGES } from "@/i18n/messages";
import { jsonResponse } from "../../../test/render";
import { BadgeActions } from "./BadgeActions";
import { MileageEditor } from "./MileageEditor";
import { SellerListingView } from "./SellerListingView";
import { CHECKING_POLL_INTERVAL_MS } from "./useSellerListing";

/** 056H inside the seller's flows: the real AnnouncementsProvider around the seller page, the
 * sell chat's files and the seller's edits, with a scripted live feed and stubbed API. */

vi.mock("@/lib/api/upload", () => ({ uploadFile: vi.fn() }));

const NOW = Date.parse("2026-12-05T10:00:00Z");
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const OTHER_USER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const OWN_TITLE = "Kia Picanto 2018, a city car";

let harness: Harness;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  harness = createHarness();
});

afterEach(() => {
  vi.useRealTimers();
});

interface SellerApi {
  listing: SellerListingDetailOut;
  /** Seller-page reads and the submission wait for these while set. */
  readGate?: Promise<void>;
  submitGate?: Promise<void>;
  /** Set when the submission is answered, so the next read returns the new state. */
  afterSubmit?: SellerListingDetailOut;
}

/** Answers the public recent list and the seller's own listing; records every request. */
function stubApi(api: SellerApi) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/listing/live/publications")) return Response.json(recentBody([]));
    if (url.endsWith("/submit")) {
      await api.submitGate;
      if (api.afterSubmit) api.listing = api.afterSubmit;
      return jsonResponse(202, api.listing);
    }
    await api.readGate;
    return jsonResponse(200, api.listing);
  });
}

function writes(fetchMock: ReturnType<typeof stubApi>): string[] {
  return fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET") !== "GET")
    .map(([url, init]) => `${init?.method} ${String(url)}`);
}

function gate(): { promise: Promise<void>; open: () => void } {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function banners(): HTMLElement[] {
  return screen.queryAllByRole("complementary", { name: "New listing" });
}

function banner(): HTMLElement | null {
  return banners()[0] ?? null;
}

/** What the provider knows of unsaved work on the page, as View reads it. */
function UnsavedProbe() {
  return <output data-testid="unsaved">{String(useAnnouncements()?.unsavedChanges)}</output>;
}

const unsaved = () => screen.getByTestId("unsaved").textContent;
/** A sell chat with nothing being written, for Save changes. */
const IDLE_CHAT = { saved: () => {}, write: async () => {}, writing: false, writeProblem: null };

function ownPublication(listing: SellerListingDetailOut) {
  return published(listing.id, { title: listing.title });
}

function sellerPage(listingId: string = LISTING_IDS.draft): ReactNode {
  return <SellerListingView listingId={listingId} />;
}

describe("uploads hold new-listing banners (NEW-2, H1)", () => {
  it("holds banners while a photo uploads, then shows one summary, and writes nothing", async () => {
    const fetchMock = stubApi({ listing: draftListing(NOW) });
    const uploads: Array<(item: unknown) => void> = [];
    vi.mocked(uploadFile).mockImplementation(
      () => new Promise((resolve) => uploads.push(resolve as (item: unknown) => void)),
    );
    renderAnnouncements(harness, { user: SELLER_USER, children: sellerPage() });
    await streamReady(harness);

    const input = document.querySelector<HTMLInputElement>('input[type=file][aria-label="Add photos"]')!;
    fireEvent.change(input, { target: { files: [new File(["png"], "side.png", { type: "image/png" })] } });
    await sendLive(harness, published(MAZDA));
    await sendLive(harness, published(KIA));
    expect(banners()).toHaveLength(0);

    await act(async () => {
      uploads[0]({ id: "a0000000-0000-4000-8000-0000000000aa", url: "/photo" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banners()).toHaveLength(1);
    expect(within(banner()!).getByText("New since you last looked")).toBeInTheDocument();
    expect(within(banner()!).getByText("2 new listings")).toBeInTheDocument();

    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));
    await advance(10_000);
    expect(banners()).toHaveLength(0);
    // The upload went through its own route; the announcements and the page wrote nothing.
    expect(writes(fetchMock)).toEqual([]);
  });

  it("releases the hold when the page with an upload in flight goes away", async () => {
    stubApi({ listing: draftListing(NOW) });
    vi.mocked(uploadFile).mockImplementation(() => new Promise(() => {}));
    const view = renderAnnouncements(harness, { user: SELLER_USER, children: sellerPage() });
    await streamReady(harness);
    const input = document.querySelector<HTMLInputElement>('input[type=file][aria-label="Add photos"]')!;
    fireEvent.change(input, { target: { files: [new File(["png"], "side.png", { type: "image/png" })] } });
    await sendLive(harness, published(MAZDA));
    expect(banners()).toHaveLength(0);

    view.rerender({ user: SELLER_USER, children: null });
    expect(banners()).toHaveLength(1);
    expect(within(banner()!).getByText(/Mazda MX-5/)).toBeInTheDocument();
  });
});

describe("the seller's own publication (NEW-2, H1)", () => {
  it("holds banners while submitting and never announces the seller's car, even before the page reads it as live", async () => {
    const draft = draftListing(NOW);
    const submission = gate();
    const api: SellerApi = {
      listing: draft,
      submitGate: submission.promise,
      afterSubmit: { ...draft, status: "checking" },
    };
    const fetchMock = stubApi(api);
    renderAnnouncements(harness, { user: SELLER_USER, children: sellerPage() });
    await streamReady(harness);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send for checks" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    // The worker publishes while the seller still waits for the submission's answer.
    await sendLive(harness, ownPublication(draft));
    await sendLive(harness, published(MAZDA));
    expect(banners()).toHaveLength(0);

    await act(async () => {
      submission.open();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/being checked against the registry/)).toBeInTheDocument();
    expect(banners()).toHaveLength(1);
    expect(banner()).not.toHaveTextContent(OWN_TITLE);
    expect(banner()).toHaveTextContent("Mazda MX-5");
    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));

    // The page's next read finds the listing live: the existing result, and still no banner.
    api.listing = { ...draft, status: "live", ends_at: "2026-12-12T10:00:00+00:00" };
    await advance(CHECKING_POLL_INTERVAL_MS);
    expect(screen.getByText("Your listing is live. Buyers see these checks.")).toBeInTheDocument();
    expect(banners()).toHaveLength(0);
    expect(writes(fetchMock)).toEqual([`POST /api/listing/listings/${draft.id}/submit`]);
  });

  it("silences the car from the URL while the seller page is still loading", async () => {
    const draft = draftListing(NOW);
    const read = gate();
    stubApi({ listing: { ...draft, status: "live" }, readGate: read.promise });
    renderAnnouncements(harness, { user: SELLER_USER, children: sellerPage() });
    await streamReady(harness);

    await sendLive(harness, ownPublication(draft));
    expect(banners()).toHaveLength(0);
    await act(async () => {
      read.open();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Your listing is live. Buyers see these checks.")).toBeInTheDocument();
    expect(banners()).toHaveLength(0);

    // Another seller's car is announced as usual on the same page.
    await sendLive(harness, published(MAZDA));
    expect(banners()).toHaveLength(1);
    expect(banner()).toHaveTextContent("Mazda MX-5");
  });

  it("silences the car in the sell chat until the seller page takes over", async () => {
    const draft = draftListing(NOW);
    const read = gate();
    stubApi({ listing: draft, readGate: read.promise });
    renderAnnouncements(harness, {
      user: SELLER_USER,
      children: <ChatListingFiles listingId={draft.id} filesRef={createRef()} onDocumentTarget={() => {}} />,
    });
    await streamReady(harness);

    await sendLive(harness, ownPublication(draft));
    await act(async () => {
      read.open();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banners()).toHaveLength(0);
    await sendLive(harness, published(MAZDA));
    expect(banner()).toHaveTextContent("Mazda MX-5");
  });

  it("a car seen while silenced is not announced after the seller leaves", async () => {
    const draft = draftListing(NOW);
    stubApi({ listing: { ...draft, status: "live" } });
    const view = renderAnnouncements(harness, { user: SELLER_USER, children: sellerPage() });
    await streamReady(harness);
    await sendLive(harness, ownPublication(draft));

    view.rerender({ user: SELLER_USER, children: null });
    await sendLive(harness, { ...ownPublication(draft), revision: 2 });
    expect(banners()).toHaveLength(0);
  });
});

describe("announcements around a held gallery read (NEW-2 with 056J2)", () => {
  const photo = (index: number) => {
    const id = `00000561-0000-4000-8000-00000000000${index}`;
    return { id, url: `/api/v1/listings/${LISTING_IDS.draft}/photos/${id}` };
  };
  function draftWithGallery(indexes: number[]): SellerListingDetailOut {
    const items = indexes.map((index) => ({
      ...photo(index),
      status: "accepted" as const,
      role: index === 1 ? ("reference" as const) : ("exterior" as const),
      reasons: [],
      action: "none" as const,
    }));
    return {
      ...draftListing(NOW),
      photos: indexes.map(photo),
      gallery_review: { revision: `rev-${indexes.length}`, order_revision: 0, ready: true, legacy: false, items },
    };
  }
  const text = (locale: "en" | "he") =>
    MESSAGES[locale] as unknown as { seller: { submit: string; delete_file: string }; announcements: { banner_label: string; dismiss: string } };
  const localBanners = (locale: "en" | "he") => screen.queryAllByRole("complementary", { name: text(locale).announcements.banner_label });

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: banners show during the read after a photo removal, then the submission holds them and the seller's car is never announced`, async () => {
      const api: SellerApi = { listing: draftWithGallery([1, 2]) };
      const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.startsWith("/api/listing/live/publications")) return Response.json(recentBody([]));
        if (method === "DELETE") return new Response(null, { status: 204 });
        if (url.endsWith("/submit")) {
          await api.submitGate;
          return jsonResponse(202, { ...api.listing, status: "checking" });
        }
        await api.readGate;
        return jsonResponse(200, api.listing);
      });
      renderAnnouncements(harness, { user: { ...SELLER_USER, locale }, locale, children: sellerPage() });
      await streamReady(harness);
      const submit = () => screen.getByRole("button", { name: text(locale).seller.submit });
      expect(submit()).toBeEnabled();

      const read = gate();
      api.readGate = read.promise;
      const deleteSecond = text(locale).seller.delete_file.split("{name}")[0];
      const second = screen.getAllByTestId("gallery-photo")[1];
      await act(async () => {
        fireEvent.click(within(second).getAllByRole("button").find((button) => button.getAttribute("aria-label")?.startsWith(deleteSecond))!);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(submit()).toBeDisabled();
      // A held read is not an upload: another seller's car is announced as usual.
      await sendLive(harness, published(MAZDA));
      expect(localBanners(locale)).toHaveLength(1);
      fireEvent.click(within(localBanners(locale)[0]).getByRole("button", { name: text(locale).announcements.dismiss }));
      await advance(10_000);

      api.listing = draftWithGallery([1]);
      await act(async () => {
        read.open();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(submit()).toBeEnabled();

      const submission = gate();
      api.submitGate = submission.promise;
      await act(async () => {
        fireEvent.click(submit());
        await vi.advanceTimersByTimeAsync(0);
      });
      await sendLive(harness, ownPublication(api.listing));
      await sendLive(harness, published(KIA));
      expect(localBanners(locale)).toHaveLength(0);
      await act(async () => {
        submission.open();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(localBanners(locale)).toHaveLength(1);
      expect(localBanners(locale)[0]).not.toHaveTextContent(OWN_TITLE);
      expect(writes(fetchMock as ReturnType<typeof stubApi>)).toEqual([
        `DELETE /api/listing/listings/${LISTING_IDS.draft}/photos/${photo(2).id}`,
        `POST /api/listing/listings/${LISTING_IDS.draft}/submit`,
      ]);
    });
  }
});

describe("guests and other accounts keep the ordinary banners", () => {
  it("a guest on a seller URL sees the car announced", async () => {
    const draft = draftListing(NOW);
    const fetchMock = stubApi({ listing: draft });
    renderAnnouncements(harness, { user: null, children: sellerPage() });
    await streamReady(harness);
    await sendLive(harness, ownPublication(draft));
    expect(banner()).toHaveTextContent(OWN_TITLE);
    expect(writes(fetchMock)).toEqual([]);
  });

  it("a signed-in visitor who does not own the listing sees it announced", async () => {
    const draft = draftListing(NOW);
    // The public projection: without the owner's private fields such as the status reason.
    const publicView: Partial<SellerListingDetailOut> = { ...draft, status: "live" };
    delete publicView.status_reason;
    stubApi({ listing: publicView as SellerListingDetailOut });
    renderAnnouncements(harness, { user: OTHER_USER, children: sellerPage() });
    await streamReady(harness);
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    await sendLive(harness, ownPublication(draft));
    expect(banner()).toHaveTextContent(OWN_TITLE);
  });
});

describe("unsaved seller edits make View ask first (NEW-2)", () => {
  async function bannerAsksToStay(): Promise<void> {
    await sendLive(harness, published(MAZDA));
    fireEvent.click(within(banner()!).getByRole("link", { name: "View Mazda MX-5 · 2024" }));
    const choice = within(banner()!).getByRole("group", { name: "Leave this page?" });
    fireEvent.click(within(choice).getByRole("button", { name: "Stay here" }));
  }

  it("a typed mileage that was not saved", async () => {
    const fetchMock = stubApi({ listing: draftListing(NOW) });
    const view = renderAnnouncements(harness, {
      user: SELLER_USER,
      children: (
        <>
          <MileageEditor
            listingId={LISTING_IDS.draft}
            mileage={84000}
            review={{ token: "t1", photo_km: null, capture_date: null, status: "missing", can_check_original: false }}
            reload={async () => {}}
            onFiles={() => {}}
            uploading={false}
          />
          <UnsavedProbe />
        </>
      ),
    });
    await streamReady(harness);
    expect(unsaved()).toBe("false");

    const field = screen.getByRole("textbox", { name: "Corrected mileage (km)" });
    fireEvent.change(field, { target: { value: "85000" } });
    expect(unsaved()).toBe("true");
    await act(async () => {
      field.blur();
    });
    await bannerAsksToStay();
    expect(field).toHaveValue("85000");
    expect(writes(fetchMock)).toEqual([]);

    fireEvent.change(field, { target: { value: "84000" } });
    expect(unsaved()).toBe("false");
    view.rerender({ user: SELLER_USER, children: <UnsavedProbe /> });
    expect(unsaved()).toBe("false");
  });

  it("a service-gap answer picked but not confirmed", async () => {
    const fetchMock = stubApi({ listing: draftListing(NOW) });
    renderAnnouncements(harness, {
      user: SELLER_USER,
      children: (
        <>
          <BadgeActions
            listingId={LISTING_IDS.draft}
            revision={1}
            actions={[serviceGapAction()]}
            onFiles={() => {}}
            reload={async () => {}}
          />
          <UnsavedProbe />
        </>
      ),
    });
    await streamReady(harness);
    fireEvent.click(screen.getByRole("radio", { name: "The car was stored or unused" }));
    expect(unsaved()).toBe("true");
    await bannerAsksToStay();
    expect(screen.getByRole("radio", { name: "The car was stored or unused" })).toBeChecked();
    expect(writes(fetchMock)).toEqual([]);
  });

  it("values typed in the sell chat that were not saved to the draft", async () => {
    const listing = asCard(draftListing(NOW)) as SellerListingOut;
    const fetchMock = stubApi({ listing: draftListing(NOW) });
    const view = renderAnnouncements(harness, {
      user: SELLER_USER,
      children: (
        <>
          <SaveChanges listing={listing} draft={{ mileage: listing.mileage + 1000 }} chat={IDLE_CHAT} />
          <UnsavedProbe />
        </>
      ),
    });
    await streamReady(harness);
    expect(unsaved()).toBe("true");
    await bannerAsksToStay();
    expect(writes(fetchMock)).toEqual([]);

    view.rerender({
      user: SELLER_USER,
      children: (
        <>
          <SaveChanges listing={listing} draft={{ mileage: listing.mileage }} chat={IDLE_CHAT} />
          <UnsavedProbe />
        </>
      ),
    });
    expect(unsaved()).toBe("false");
  });
});
