import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { DraftFileOut, Problem } from "@/lib/api/types";
import { SerialDraftRevision } from "../../../test/serial-draft-revision";
import {
  deleteDraftFile,
  inspectDraftFile,
  saveGalleryOrder,
  uploadDraftFile,
  type DraftFilePurpose,
  type DraftFileUploadOut,
  type FileInspectionOut,
  type StoredDraftFile,
} from "./draft-files-api";
import { UploadQueue, type UploadEntry } from "./upload-queue";

vi.mock("./draft-files-api", () => ({
  inspectDraftFile: vi.fn(),
  uploadDraftFile: vi.fn(),
  deleteDraftFile: vi.fn(),
  saveGalleryOrder: vi.fn(),
}));

const DRAFT = "draft-1";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function problem(status: number, code: string): ApiError {
  return new ApiError({ status, code, request_id: null } satisfies Problem);
}

function image(name: string): File {
  return new File(["x"], name, { type: "image/jpeg" });
}

const PHOTO: FileInspectionOut = { kind: "gallery", mileage_km: null, plate_match: "unknown", reason: null };
const LICENCE: FileInspectionOut = { kind: "licence", mileage_km: null, plate_match: "match", reason: null };
const UNCERTAIN: FileInspectionOut = { kind: "uncertain", mileage_km: null, plate_match: "unknown", reason: "mixed_content" };

function meter(km: number | null): FileInspectionOut {
  return { kind: "odometer", mileage_km: km, plate_match: "unknown", reason: km === null ? "trip_meter" : null };
}

/** listing-service as far as the queue sees it: one revision per write, a stale one refused. */
class FakeDraft {
  revision = 1;
  stored: StoredDraftFile[] = [];
  uploads: { name: string; purpose: DraftFilePurpose; operationId: string; revision: number }[] = [];
  inspecting = 0;
  mostInspecting = 0;
  inspections = new Map<string, FileInspectionOut | Promise<FileInspectionOut>>();
  failNextUpload: ApiError | null = null;
  /** The next upload is stored, but its answer never reaches the browser. */
  loseNextAnswer = false;
  /** Answers already given, by operation ID, for the server to replay. */
  answered = new Map<string, { revision: number; answer: DraftFileUploadOut }>();
  /** The gallery review's answer for each stored photo, by file name. */
  reviews = new Map<string, Pick<DraftFileOut, "status" | "role">>();
  reads = 0;
  onRead: ((reads: number) => void) | null = null;
  holdUploads = false;
  heldUploads: (() => void)[] = [];

  install(): void {
    vi.mocked(inspectDraftFile).mockImplementation(async (_draft, file) => {
      this.inspecting += 1;
      this.mostInspecting = Math.max(this.mostInspecting, this.inspecting);
      try {
        const answer = this.inspections.get(file.name);
        if (!answer) throw new Error(`no inspection for ${file.name}`);
        return await answer;
      } finally {
        this.inspecting -= 1;
      }
    });
    vi.mocked(uploadDraftFile).mockImplementation(async (_draft, file, purpose, revision, operationId, onProgress) => {
      this.uploads.push({ name: file.name, purpose, operationId, revision });
      onProgress(0.5);
      if (this.holdUploads) await new Promise<void>((done) => this.heldUploads.push(done));
      if (this.failNextUpload) {
        const failure = this.failNextUpload;
        this.failNextUpload = null;
        throw failure;
      }
      // As listing-service: an operation already answered is replayed before the revision is checked.
      const earlier = this.answered.get(operationId);
      if (earlier?.revision === revision) return earlier.answer;
      if (revision !== this.revision) throw problem(409, "draft_changed");
      this.revision += 1;
      const position = this.stored.filter((stored) => stored.purpose === purpose).length + 1;
      const file_ = { id: `id-${file.name}`, purpose, position, original_filename: file.name, role: "none" as const };
      this.stored.push(file_);
      const answer = { file: file_, revision: this.revision };
      this.answered.set(operationId, { revision, answer });
      if (this.loseNextAnswer) {
        this.loseNextAnswer = false;
        throw problem(0, "network_error");
      }
      return answer;
    });
    vi.mocked(deleteDraftFile).mockImplementation(async (_draft, fileId, revision) => {
      if (revision !== this.revision) throw problem(409, "draft_changed");
      this.revision += 1;
      this.stored = this.stored.filter((stored) => stored.id !== fileId);
    });
    vi.mocked(saveGalleryOrder).mockImplementation(async (_draft, order, revision) => {
      if (revision !== this.revision) throw problem(409, "draft_changed");
      this.revision += 1;
      for (const file of this.stored) if (order.includes(file.id)) file.position = order.indexOf(file.id) + 1;
      return { revision: this.revision };
    });
  }

  /** `GET /sell/drafts/{id}`'s files: gallery photos reviewed as `reviews` says, else stored. */
  files(): DraftFileOut[] {
    this.reads += 1;
    this.onRead?.(this.reads);
    return this.stored.map((file) => ({
      ...file,
      status: "stored",
      ...(file.purpose === "gallery" ? this.reviews.get(file.original_filename) : undefined),
    }));
  }
}

let server: FakeDraft;
let settled: (number | null)[];

interface QueueSetup {
  storedFiles?: StoredDraftFile[];
  resumedMeterKm?: number | null;
  lowestKm?: number | null;
  revision?: number;
}

function queueFor(options: QueueSetup = {}) {
  const revision = new SerialDraftRevision(options.revision ?? server.revision, async () => server.revision);
  const queue = new UploadQueue({
    draftId: DRAFT,
    revision,
    storedFiles: options.storedFiles ?? [],
    resumedMeterKm: options.resumedMeterKm ?? null,
    readFiles: async () => server.files(),
    wait: async () => undefined,
  });
  queue.follow(options.lowestKm ?? null, (reading) => settled.push(reading));
  return queue;
}

/** Lets every pending answer arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await Promise.resolve();
  await new Promise((done) => setTimeout(done, 0));
}

function byName(queue: UploadQueue, name: string): UploadEntry {
  const entry = queue.read().entries.find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`no entry ${name}`);
  return entry;
}

beforeEach(() => {
  server = new FakeDraft();
  server.install();
  settled = [];
});

afterEach(() => {
  vi.mocked(inspectDraftFile).mockReset();
  vi.mocked(uploadDraftFile).mockReset();
  vi.mocked(deleteDraftFile).mockReset();
  vi.mocked(saveGalleryOrder).mockReset();
});

describe("065D D1: one mixed selection", () => {
  it("sends four photos, a licence and a meter to their places in selection order, and asks nothing", async () => {
    const names = ["meter.jpg", "photo-1.jpg", "licence.jpg", "photo-2.jpg", "photo-3.jpg", "photo-4.jpg"];
    server.inspections.set("meter.jpg", meter(85_000));
    server.inspections.set("licence.jpg", LICENCE);
    for (const name of names.filter((candidate) => candidate.startsWith("photo"))) server.inspections.set(name, PHOTO);
    const queue = queueFor();

    queue.add(names.map(image));
    expect(queue.read().entries.map((entry) => entry.stage)).toEqual(Array(6).fill("checking"));
    await settle();

    expect(server.mostInspecting).toBe(2);
    expect(server.uploads.map(({ name, purpose }) => [name, purpose])).toEqual([
      ["meter.jpg", "odometer"],
      ["photo-1.jpg", "gallery"],
      ["licence.jpg", "document"],
      ["photo-2.jpg", "gallery"],
      ["photo-3.jpg", "gallery"],
      ["photo-4.jpg", "gallery"],
    ]);
    expect(queue.read().entries.every((entry) => entry.stage === "stored")).toBe(true);
    expect(byName(queue, "meter.jpg").meterKm).toBe(85_000);
    expect(settled).toEqual([85_000]);
    // Uploaded in selection order, the gallery already starts with the first photo.
    expect(saveGalleryOrder).not.toHaveBeenCalled();
    expect(server.stored.filter((file) => file.purpose === "gallery")[0].original_filename).toBe("photo-1.jpg");
  });

  it("settles photos alone without a reading, once, so the km are asked once", async () => {
    for (const name of ["a.jpg", "b.jpg"]) server.inspections.set(name, PHOTO);
    const queue = queueFor();

    queue.add([image("a.jpg"), image("b.jpg")]);
    await settle();

    expect(settled).toEqual([null]);
  });
});

describe("065D D2: out of order, removed, failed and switched files", () => {
  it("stores in selection order when the checks finish in reverse", async () => {
    const first = deferred<FileInspectionOut>();
    const second = deferred<FileInspectionOut>();
    server.inspections.set("first.jpg", first.promise);
    server.inspections.set("second.jpg", second.promise);
    const queue = queueFor();

    queue.add([image("first.jpg"), image("second.jpg")]);
    second.resolve(PHOTO);
    await settle();
    expect(server.uploads).toEqual([]);
    expect(byName(queue, "second.jpg").stage).toBe("waiting");

    first.resolve(PHOTO);
    await settle();
    expect(server.uploads.map(({ name }) => name)).toEqual(["first.jpg", "second.jpg"]);
  });

  it("deletes a file removed while it was uploading, and drops one removed while it was checked", async () => {
    const check = deferred<FileInspectionOut>();
    server.inspections.set("kept.jpg", PHOTO);
    server.inspections.set("gone.jpg", PHOTO);
    server.inspections.set("unchecked.jpg", check.promise);
    server.holdUploads = true;
    const queue = queueFor();

    queue.add([image("kept.jpg"), image("gone.jpg"), image("unchecked.jpg")]);
    await settle();
    queue.remove(byName(queue, "unchecked.jpg").key);
    server.heldUploads.shift()!();
    await settle();
    queue.remove(byName(queue, "gone.jpg").key);
    expect(byName(queue, "gone.jpg").stage).toBe("removing");
    server.heldUploads.shift()!();
    await settle();
    check.resolve(PHOTO);
    await settle();

    expect(deleteDraftFile).toHaveBeenCalledWith(DRAFT, "id-gone.jpg", expect.any(Number), expect.any(String));
    expect(queue.read().entries.map((entry) => entry.name)).toEqual(["kept.jpg"]);
    expect(server.stored.map((file) => file.id)).toEqual(["id-kept.jpg"]);
    expect(server.uploads.map(({ name }) => name)).not.toContain("unchecked.jpg");
    expect(settled).toEqual([null]);
  });

  it("keeps the stored siblings of a failed upload and retries it with the same operation", async () => {
    for (const name of ["a.jpg", "b.jpg", "c.jpg"]) server.inspections.set(name, PHOTO);
    const queue = queueFor();
    vi.mocked(uploadDraftFile).mockImplementationOnce(async () => {
      throw problem(503, "draft_storage_unavailable");
    });

    queue.add([image("a.jpg"), image("b.jpg"), image("c.jpg")]);
    await settle();
    expect(byName(queue, "a.jpg").stage).toBe("failed");
    expect(byName(queue, "b.jpg").stage).toBe("stored");
    expect(byName(queue, "c.jpg").stage).toBe("stored");
    expect(settled).toEqual([]);

    queue.retry(byName(queue, "a.jpg").key);
    await settle();

    // The failed attempt is offered once more as it was; its stale revision proves it never landed.
    const attempts = vi.mocked(uploadDraftFile).mock.calls
      .filter(([, file]) => file.name === "a.jpg")
      .map(([, , , revision, operationId]) => ({ revision, operationId }));
    const [failed, offered, fresh] = attempts;
    expect(offered).toEqual(failed);
    expect(fresh.operationId).not.toBe(failed.operationId);
    expect(byName(queue, "a.jpg").stage).toBe("stored");
    expect(settled).toEqual([null]);
    // a.jpg arrived last, so the selection order is saved with it first.
    expect(saveGalleryOrder).toHaveBeenCalledWith(DRAFT, ["id-a.jpg", "id-b.jpg", "id-c.jpg"], expect.any(Number), expect.any(String));
  });

  it("replays a stored photo whose answer was lost, instead of storing it twice", async () => {
    for (const name of ["first.jpg", "second.jpg"]) server.inspections.set(name, PHOTO);
    server.loseNextAnswer = true;
    const queue = queueFor();

    queue.add([image("first.jpg"), image("second.jpg")]);
    await settle();
    expect(byName(queue, "first.jpg").stage).toBe("failed");
    expect(byName(queue, "second.jpg").stage).toBe("stored");

    queue.retry(byName(queue, "first.jpg").key);
    await settle();

    const [lost, retried] = server.uploads.filter(({ name }) => name === "first.jpg");
    expect(retried).toEqual(lost);
    expect(server.stored.map((file) => file.id)).toEqual(["id-first.jpg", "id-second.jpg"]);
    expect(byName(queue, "first.jpg")).toMatchObject({ stage: "stored", fileId: "id-first.jpg" });
    // The replay leaves the draft's revision where the second upload put it, so the next write lands.
    queue.remove(byName(queue, "first.jpg").key);
    await settle();
    expect(deleteDraftFile).toHaveBeenCalledTimes(1);
    expect(deleteDraftFile).toHaveBeenCalledWith(DRAFT, "id-first.jpg", 3, expect.any(String));
    expect(server.stored.map((file) => file.id)).toEqual(["id-second.jpg"]);
  });

  it("lets a failed optional file be skipped so the rest settle", async () => {
    server.inspections.set("licence.pdf", { ...LICENCE, kind: "document" });
    server.inspections.set("photo.jpg", PHOTO);
    server.failNextUpload = problem(503, "draft_storage_unavailable");
    const queue = queueFor();

    queue.add([new File(["%PDF"], "licence.pdf", { type: "application/pdf" }), image("photo.jpg")]);
    await settle();
    expect(byName(queue, "licence.pdf").stage).toBe("failed");
    expect(byName(queue, "photo.jpg").stage).toBe("stored");
    expect(settled).toEqual([]);

    queue.skip(byName(queue, "licence.pdf").key);
    await settle();

    expect(byName(queue, "licence.pdf").stage).toBe("skipped");
    expect(settled).toEqual([null]);
  });

  it("ignores late answers once the seller switches to another plate", async () => {
    const check = deferred<FileInspectionOut>();
    server.inspections.set("photo.jpg", check.promise);
    const queue = queueFor();

    queue.add([image("photo.jpg")]);
    queue.stop();
    check.resolve(PHOTO);
    await settle();

    expect(uploadDraftFile).not.toHaveBeenCalled();
    expect(byName(queue, "photo.jpg").stage).toBe("checking");
    expect(settled).toEqual([]);
  });

  it("gives no reading for meters that disagree, or for km read from an old licence", async () => {
    server.inspections.set("meter-1.jpg", meter(85_000));
    server.inspections.set("meter-2.jpg", meter(91_000));
    server.inspections.set("licence.jpg", { ...LICENCE, mileage_km: 40_000 });
    const queue = queueFor();

    queue.add([image("licence.jpg")]);
    await settle();
    expect(settled).toEqual([null]);

    queue.add([image("meter-1.jpg"), image("meter-2.jpg")]);
    await settle();
    expect(settled).toEqual([null]);

    queue.remove(byName(queue, "meter-2.jpg").key);
    await settle();
    expect(settled).toEqual([null, 85_000]);
  });

  it("signals no reading again when the meter it came from is removed", async () => {
    server.inspections.set("meter.jpg", meter(85_000));
    const queue = queueFor();

    queue.add([image("meter.jpg")]);
    await settle();
    queue.remove(byName(queue, "meter.jpg").key);
    await settle();

    expect(settled).toEqual([85_000, null]);
  });

  it("does not use a reading below the registry's last test", async () => {
    server.inspections.set("meter.jpg", meter(12_000));
    const queue = queueFor({ lowestKm: 40_000 });

    queue.add([image("meter.jpg")]);
    await settle();

    expect(byName(queue, "meter.jpg").meterKm).toBe(12_000);
    expect(settled).toEqual([null]);
  });

  it("holds another car's licence for replacement, never storing it", async () => {
    server.inspections.set("wrong.jpg", { ...LICENCE, plate_match: "mismatch" });
    server.inspections.set("right.jpg", LICENCE);
    const queue = queueFor();

    queue.add([image("wrong.jpg")]);
    await settle();
    expect(byName(queue, "wrong.jpg")).toMatchObject({ stage: "held", hold: "wrong_licence" });
    expect(uploadDraftFile).not.toHaveBeenCalled();
    expect(settled).toEqual([]);

    queue.replace(byName(queue, "wrong.jpg").key, image("right.jpg"));
    await settle();

    expect(queue.read().entries.map((entry) => [entry.name, entry.stage])).toEqual([["right.jpg", "stored"]]);
    expect(server.uploads.map(({ purpose }) => purpose)).toEqual(["document"]);
    expect(settled).toEqual([null]);
  });
});

describe("065D: files that cannot be identified never default to the gallery", () => {
  it("holds an uncertain file privately until the seller chooses, without holding back the others", async () => {
    server.inspections.set("unclear.jpg", UNCERTAIN);
    server.inspections.set("photo.jpg", PHOTO);
    const queue = queueFor();

    queue.add([image("unclear.jpg"), image("photo.jpg")]);
    await settle();
    expect(byName(queue, "unclear.jpg")).toMatchObject({ stage: "held", hold: "choose" });
    expect(server.uploads.map(({ name }) => name)).toEqual(["photo.jpg"]);
    expect(settled).toEqual([]);

    queue.choose(byName(queue, "unclear.jpg").key, "odometer");
    await settle();

    expect(server.uploads.map(({ name, purpose }) => [name, purpose])).toEqual([
      ["photo.jpg", "gallery"],
      ["unclear.jpg", "odometer"],
    ]);
    expect(byName(queue, "unclear.jpg").meterKm).toBeNull();
    expect(settled).toEqual([null]);
  });

  it("holds a file whose check failed, and checks it again on request", async () => {
    server.inspections.set("photo.jpg", Promise.reject(problem(503, "file_reader_unavailable")));
    const queue = queueFor();

    queue.add([image("photo.jpg")]);
    await settle();
    expect(byName(queue, "photo.jpg")).toMatchObject({ stage: "held", hold: "choose", inspectionFailed: true });
    expect(uploadDraftFile).not.toHaveBeenCalled();

    server.inspections.set("photo.jpg", PHOTO);
    queue.checkAgain(byName(queue, "photo.jpg").key);
    await settle();

    expect(server.uploads.map(({ purpose }) => purpose)).toEqual(["gallery"]);
  });

  it("refuses a file the server would refuse without calling it", async () => {
    const queue = queueFor();

    queue.add([new File(["x"], "notes.txt", { type: "text/plain" })]);
    await settle();

    expect(byName(queue, "notes.txt")).toMatchObject({ stage: "failed", problem: { code: "unsupported_file_type" } });
    expect(inspectDraftFile).not.toHaveBeenCalled();
  });
});

describe("065D: the gallery after a batch settles", () => {
  it("stays busy until the review names a cover, then makes the first outside photo the cover", async () => {
    for (const name of ["inside.jpg", "outside.jpg"]) {
      server.inspections.set(name, PHOTO);
      server.reviews.set(name, { status: "queued", role: "none" });
    }
    server.onRead = (reads) => {
      if (reads < 3) return;
      server.reviews.set("inside.jpg", { status: "accepted", role: "detail" });
      server.reviews.set("outside.jpg", { status: "accepted", role: "exterior" });
    };
    const queue = queueFor();
    const busyWhileStored: boolean[] = [];
    queue.subscribe(() => {
      const { entries, busy } = queue.read();
      if (entries.every((entry) => entry.stage === "stored")) busyWhileStored.push(busy);
    });

    queue.add([image("inside.jpg"), image("outside.jpg")]);
    await settle();

    expect(busyWhileStored[0]).toBe(true);
    expect(queue.read()).toMatchObject({ busy: false, ordering: "settled" });
    expect(saveGalleryOrder).toHaveBeenLastCalledWith(DRAFT, ["id-outside.jpg", "id-inside.jpg"], expect.any(Number), expect.any(String));
    expect(settled).toEqual([null]);
  });
});

describe("065D: revisions and resumed drafts", () => {
  it("065E: a resumed gallery under review stays busy until the accepted cover is read", async () => {
    const pending = { id: "p", purpose: "gallery", position: 1, original_filename: "p.jpg", role: "none", status: "reviewing" } as const;
    server.stored.push({ ...pending });
    server.reviews.set("p.jpg", { status: "accepted", role: "exterior" });
    const queue = queueFor({ storedFiles: [pending] });
    expect(queue.read().busy).toBe(true);
    await settle();
    expect(queue.read().busy).toBe(false);
    expect(server.reads).toBeGreaterThan(0);
    expect(saveGalleryOrder).not.toHaveBeenCalled();
  });

  it("after a reload counts the resumed meter's km, until that meter is removed", async () => {
    const photo: StoredDraftFile = { id: "id-photo", purpose: "gallery", position: 1, original_filename: "photo.jpg", role: "none" };
    const meterFile: StoredDraftFile = { id: "id-meter", purpose: "odometer", position: 1, original_filename: "meter.jpg", role: "none" };
    server.revision = 3;
    server.stored.push({ ...photo }, { ...meterFile });
    const queue = queueFor({ storedFiles: [photo, meterFile], resumedMeterKm: 88_000 });

    queue.remove(byName(queue, "photo.jpg").key);
    await settle();
    expect(settled).toEqual([88_000]);

    queue.remove(byName(queue, "meter.jpg").key);
    await settle();
    expect(settled).toEqual([88_000, null]);
    expect(queue.read().entries).toEqual([]);
  });

  it("reloads a stale revision and sends the upload again with a new operation", async () => {
    server.inspections.set("photo.jpg", PHOTO);
    server.revision = 4;
    const queue = queueFor({ revision: 3 });

    queue.add([image("photo.jpg")]);
    await settle();

    const [stale, fresh] = server.uploads;
    expect([stale.revision, fresh.revision]).toEqual([3, 4]);
    expect(stale.operationId).not.toBe(fresh.operationId);
    expect(byName(queue, "photo.jpg").stage).toBe("stored");
  });

  it("shows a resumed draft's files and counts its photos in the cover order", async () => {
    const resumed: StoredDraftFile = { id: "id-old.jpg", purpose: "gallery", position: 1, original_filename: "old.jpg", role: "exterior" };
    server.inspections.set("new.jpg", PHOTO);
    server.stored.push({ ...resumed });
    const queue = queueFor({ storedFiles: [resumed] });
    expect(queue.read().entries).toMatchObject([{ name: "old.jpg", stage: "stored", fileId: "id-old.jpg" }]);
    expect(settled).toEqual([]);

    queue.add([image("new.jpg")]);
    await settle();

    expect(queue.read().entries.map((entry) => entry.name)).toEqual(["old.jpg", "new.jpg"]);
    expect(saveGalleryOrder).not.toHaveBeenCalled();
    expect(settled).toEqual([null]);
  });
});
