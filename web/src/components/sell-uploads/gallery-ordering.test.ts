import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { DraftFileOut } from "@/lib/api/types";
import { SerialDraftRevision } from "../../../test/serial-draft-revision";
import { saveGalleryOrder } from "./draft-files-api";
import { GalleryOrdering } from "./gallery-ordering";

vi.mock("./draft-files-api", () => ({ saveGalleryOrder: vi.fn() }));

type Review = Pick<DraftFileOut, "status" | "role">;

const QUEUED: Review = { status: "queued", role: "none" };
const DETAIL: Review = { status: "accepted", role: "detail" };
const EXTERIOR: Review = { status: "accepted", role: "exterior" };
const REFERENCE: Review = { status: "accepted", role: "reference" };
const REJECTED_EXTERIOR: Review = { status: "rejected", role: "exterior" };

/** The server's gallery: its order, and each photo's review, which may change between reads. */
class FakeGallery {
  order: string[] = [];
  revision = 1;
  reviews: Review[][] = [];
  reads = 0;
  readFailures = 0;

  files = async (): Promise<DraftFileOut[]> => {
    this.reads += 1;
    if (this.readFailures > 0) {
      this.readFailures -= 1;
      throw new ApiError({ status: 503, code: "service_unavailable", request_id: null });
    }
    const reviews = this.reviews.length > 1 ? this.reviews.shift()! : this.reviews[0];
    return this.order.map((id, index) => ({
      id, purpose: "gallery", position: index + 1, original_filename: `${id}.jpg`, ...reviews[Number(id.slice(1))],
    }));
  };
}

let gallery: FakeGallery;
let changes: number;

function ordering(resumedOrder: string[] = []) {
  const arranged = new GalleryOrdering({
    draftId: "draft-1",
    revision: new SerialDraftRevision(gallery.revision, async () => gallery.revision),
    readFiles: gallery.files,
    resumedOrder,
    onChange: () => (changes += 1),
    wait: async () => undefined,
  });
  return arranged;
}

/** Photos p0, p1, … uploaded in this order, so the server holds them in it. */
function uploaded(arranged: GalleryOrdering, count: number): string[] {
  const ids = Array.from({ length: count }, (_, index) => `p${index}`);
  for (const id of ids) {
    gallery.order.push(id);
    arranged.uploaded(id);
  }
  return ids;
}

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) await new Promise((done) => setTimeout(done, 0));
}

beforeEach(() => {
  gallery = new FakeGallery();
  changes = 0;
  vi.mocked(saveGalleryOrder).mockReset();
  vi.mocked(saveGalleryOrder).mockImplementation(async (_draft, order, revision) => {
    expect(revision).toBe(gallery.revision);
    gallery.order = [...order];
    gallery.revision += 1;
    return { revision: gallery.revision };
  });
});

describe("065D: the cover follows the late gallery review", () => {
  it("waits for the review, then makes the first accepted outside photo the cover, once", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 3);
    gallery.reviews = [[QUEUED, QUEUED, QUEUED], [DETAIL, QUEUED, QUEUED], [DETAIL, DETAIL, EXTERIOR]];

    arranged.arrange(ids);
    expect(arranged.state).toBe("settling");
    await settle();

    expect(gallery.reads).toBe(4); // Includes the preview read after the cover moved.
    expect(saveGalleryOrder).toHaveBeenCalledOnce();
    expect(gallery.order).toEqual(["p2", "p0", "p1"]);
    expect(arranged.state).toBe("settled");
    expect(changes).toBeGreaterThanOrEqual(2);
  });

  it("takes a reference photo as an outside photo, and never a refused one", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 4);
    gallery.reviews = [[DETAIL, REJECTED_EXTERIOR, REFERENCE, EXTERIOR]];

    arranged.arrange(ids);
    await settle();

    expect(gallery.order[0]).toBe("p2");
  });

  it("leaves the order alone when no photo is an accepted outside photo", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 2);
    gallery.reviews = [[DETAIL, REJECTED_EXTERIOR]];

    arranged.arrange(ids);
    await settle();

    expect(saveGalleryOrder).not.toHaveBeenCalled();
    expect(arranged.state).toBe("settled");
  });

  it("saves the order the files were selected in before the review answers", async () => {
    const arranged = ordering();
    uploaded(arranged, 3);
    gallery.reviews = [[DETAIL, DETAIL, DETAIL]];

    arranged.arrange(["p2", "p0", "p1"]);
    await settle();

    expect(saveGalleryOrder).toHaveBeenCalledOnce();
    expect(gallery.order).toEqual(["p2", "p0", "p1"]);
  });
});

describe("065D: a cover the seller chose or already had stays", () => {
  it("never reorders over an order the seller set elsewhere", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 3);
    gallery.order = ["p1", "p0", "p2"];
    gallery.reviews = [[DETAIL, DETAIL, EXTERIOR]];

    arranged.arrange(ids);
    await settle();

    expect(saveGalleryOrder).not.toHaveBeenCalled();
    expect(gallery.order).toEqual(["p1", "p0", "p2"]);

    arranged.arrange(ids);
    await settle();
    expect(saveGalleryOrder).not.toHaveBeenCalled();
  });

  it("keeps a resumed draft's cover when new photos arrive", async () => {
    gallery.order = ["p0"];
    const arranged = ordering(["p0"]);
    gallery.order.push("p1");
    arranged.uploaded("p1");
    gallery.reviews = [[DETAIL, EXTERIOR]];

    arranged.arrange(["p0", "p1"]);
    await settle();

    expect(saveGalleryOrder).not.toHaveBeenCalled();
  });
});

describe("065D: failures keep the listing waiting until the order settles", () => {
  it("reads again after a failed read, gives up after three, and settles on retry", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 2);
    gallery.reviews = [[DETAIL, EXTERIOR]];
    gallery.readFailures = 3;

    arranged.arrange(ids);
    await settle();
    expect(arranged.state).toBe("failed");
    expect(saveGalleryOrder).not.toHaveBeenCalled();

    arranged.retry();
    await settle();
    expect(arranged.state).toBe("settled");
    expect(gallery.order).toEqual(["p1", "p0"]);
  });

  it("gives up on a review that never ends, without saving a cover", async () => {
    const arranged = ordering();
    const ids = uploaded(arranged, 2);
    gallery.reviews = [[QUEUED, QUEUED]];

    arranged.arrange(ids);
    await settle();

    expect(arranged.state).toBe("failed");
    expect(gallery.reads).toBe(31);
    expect(saveGalleryOrder).not.toHaveBeenCalled();
  });

  it("drops an older batch's answers when a newer batch starts", async () => {
    const arranged = ordering();
    uploaded(arranged, 2);
    gallery.reviews = [[QUEUED, QUEUED], [DETAIL, EXTERIOR]];

    arranged.arrange(["p0", "p1"]);
    arranged.arrange(["p0", "p1"]);
    await settle();

    expect(saveGalleryOrder).toHaveBeenCalledOnce();
    expect(arranged.state).toBe("settled");
  });
});
