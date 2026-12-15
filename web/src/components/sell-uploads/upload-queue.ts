import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { DOCUMENT_RULES, fileProblem, PHOTO_RULES } from "@/lib/file-rules";
import {
  deleteDraftFile,
  inspectDraftFile,
  saveGalleryOrder,
  uploadDraftFile,
  type DraftFilePurpose,
  type FileInspectionOut,
  type StoredDraftFile,
} from "./draft-files-api";
import { newOperationId, type DraftRevision } from "./draft-revision";

/** Where one selected file is on its way into the draft. */
export type UploadStage =
  | "checking"
  | "held"
  | "waiting"
  | "uploading"
  | "stored"
  | "failed"
  | "skipped"
  | "removing";

/** Why a file waits for the seller: its kind is unknown, or it is another car's licence. */
export type Hold = "choose" | "wrong_licence";

export interface UploadEntry {
  key: number;
  name: string;
  stage: UploadStage;
  destination: DraftFilePurpose | null;
  hold: Hold | null;
  /** The file could not be identified at all; the seller may ask again. */
  inspectionFailed: boolean;
  /** From 0 to 1 while uploading, null otherwise. */
  progress: number | null;
  problem: Problem | null;
  /** The odometer total read from this file. It counts only once the file is stored. */
  meterKm: number | null;
  fileId: string | null;
}

export interface UploadQueueOptions {
  draftId: string;
  revision: DraftRevision;
  /** The files a resumed draft already holds. */
  storedFiles: StoredDraftFile[];
  /** The km a resumed draft's meter photos gave, when its km came from them. */
  resumedMeterKm: number | null;
}

interface QueuedFile {
  entry: UploadEntry;
  file: File | null;
  role: StoredDraftFile["role"];
  /** Reused when the same write is retried at the same revision. */
  operation: { id: string; revision: number } | null;
  inspecting: boolean;
  removeRequested: boolean;
}

/** At most this many files are identified at once (065D). */
const MOST_INSPECTIONS = 2;
const MOST_KM = 999_999;
/** Stages that still change what the draft holds. */
const BUSY: UploadStage[] = ["checking", "held", "waiting", "uploading", "removing"];
/** A failed file also keeps the files from settling, until it is sent again or skipped. */
const UNSETTLED: UploadStage[] = [...BUSY, "failed"];

function isRetryable(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500 || problem.status === 429;
}

function sameOrder(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

/** 065D: one drop of photos, licence and meter into a private draft. Each file is identified
 * privately, at most two at a time, and stored in the order it was selected, one revision at a
 * time. A file that is not certainly a photo never reaches the gallery: it waits for the seller.
 * Once stopped (another car, or the seller left), late answers change nothing. */
export class UploadQueue {
  private lowestKm: number | null = null;
  private onSettled: (reading: number | null) => void = () => {};
  private items: QueuedFile[];
  private snapshot: UploadEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private nextKey = 0;
  private inspections = 0;
  private committing = false;
  private stopped = false;
  /** The gallery order the server holds, as far as this queue knows. */
  private galleryOrder: string[];
  private orderSaving = false;
  private refusedOrder: string[] | null = null;
  /** Whether the seller added or removed a file here; resumed files alone never settle. */
  private changedHere = false;
  /** The reading last signalled; undefined before the first. */
  private signalled: number | null | undefined = undefined;

  constructor(private readonly options: UploadQueueOptions) {
    const stored = [...options.storedFiles].sort((first, second) => first.position - second.position);
    this.items = stored.map((file) => this.resumed(file));
    this.galleryOrder = stored.filter((file) => file.purpose === "gallery").map((file) => file.id);
    this.publish();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly entries = (): UploadEntry[] => this.snapshot;

  /** L-16: `lowestKm` is the registry's lower bound for the odometer; a reading below it is not
   * used. `onSettled` hears, once every selected file is stored or skipped, the one plausible
   * meter reading or null. */
  follow(lowestKm: number | null, onSettled: (reading: number | null) => void): void {
    this.lowestKm = lowestKm;
    this.onSettled = onSettled;
  }

  /** Starts after `stop`, as when a component mounts again. */
  start(): void {
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
  }

  add(files: File[]): void {
    for (const file of files) this.items.push(this.selected(file));
    this.changedHere ||= files.length > 0;
    this.changed();
    this.inspectNext();
  }

  /** The seller's choice for a file whose kind is unknown. */
  choose(key: number, destination: DraftFilePurpose): void {
    const item = this.find(key);
    if (item?.entry.hold !== "choose") return;
    this.update(item, { stage: "waiting", destination, hold: null, inspectionFailed: false, problem: null, meterKm: null });
    this.commitNext();
  }

  /** Identifies the file again, after the first attempt had no answer. */
  checkAgain(key: number): void {
    const item = this.find(key);
    if (!item?.entry.inspectionFailed) return;
    this.update(item, { stage: "checking", hold: null, inspectionFailed: false, problem: null });
    this.inspectNext();
  }

  /** Sends a failed file again: its upload, or its check when it never had one. */
  retry(key: number): void {
    const item = this.find(key);
    if (item?.entry.stage !== "failed") return;
    const stage = item.entry.destination ? "waiting" : "checking";
    this.update(item, { stage, problem: null });
    this.inspectNext();
    this.commitNext();
  }

  /** Leaves an optional file out, so the others can settle without it. */
  skip(key: number): void {
    const item = this.find(key);
    if (item?.entry.stage !== "failed" && item?.entry.stage !== "held") return;
    this.update(item, { stage: "skipped", hold: null, problem: null });
  }

  remove(key: number): void {
    const item = this.find(key);
    if (!item) return;
    const { stage } = item.entry;
    if (stage === "removing") return;
    this.changedHere = true;
    if (stage === "uploading") {
      item.removeRequested = true;
      this.update(item, { stage: "removing" });
    } else if (stage === "stored") {
      void this.deleteStored(item);
    } else {
      this.drop(item);
    }
  }

  /** A wrong licence out, its replacement in at the end of the queue. */
  replace(key: number, file: File): void {
    this.remove(key);
    this.add([file]);
  }

  private resumed(file: StoredDraftFile): QueuedFile {
    return {
      entry: {
        key: this.nextKey++, name: file.original_filename, stage: "stored", destination: file.purpose, hold: null,
        inspectionFailed: false, progress: null, problem: null, fileId: file.id,
        meterKm: file.purpose === "odometer" ? this.options.resumedMeterKm : null,
      },
      file: null, role: file.role, operation: null, inspecting: false, removeRequested: false,
    };
  }

  private selected(file: File): QueuedFile {
    return {
      entry: {
        key: this.nextKey++, name: file.name, stage: "checking", destination: null, hold: null,
        inspectionFailed: false, progress: null, problem: null, meterKm: null, fileId: null,
      },
      file, role: "none", operation: null, inspecting: false, removeRequested: false,
    };
  }

  private find(key: number): QueuedFile | undefined {
    return this.items.find((item) => item.entry.key === key);
  }

  /** False once the item was removed or the queue stopped: its late answers are ignored. */
  private isCurrent(item: QueuedFile): boolean {
    return !this.stopped && this.items.includes(item);
  }

  private update(item: QueuedFile, change: Partial<UploadEntry>): void {
    item.entry = { ...item.entry, ...change };
    this.changed();
  }

  private drop(item: QueuedFile): void {
    this.items = this.items.filter((other) => other !== item);
    this.galleryOrder = this.galleryOrder.filter((id) => id !== item.entry.fileId);
    this.changed();
    this.commitNext();
  }

  private inspectNext(): void {
    while (!this.stopped && this.inspections < MOST_INSPECTIONS) {
      const next = this.items.find((item) => item.entry.stage === "checking" && !item.inspecting);
      if (!next) return;
      void this.inspect(next);
    }
  }

  private async inspect(item: QueuedFile): Promise<void> {
    const code = fileProblem(item.file!, DOCUMENT_RULES);
    if (code) return this.update(item, { stage: "failed", problem: { status: 0, code, request_id: null } });
    item.inspecting = true;
    this.inspections += 1;
    try {
      const inspection = await inspectDraftFile(this.options.draftId, item.file!);
      if (this.isCurrent(item)) this.classify(item, inspection);
    } catch (error) {
      if (this.isCurrent(item)) {
        this.update(item, { stage: "held", hold: "choose", inspectionFailed: true, problem: problemOf(error) });
      }
    } finally {
      item.inspecting = false;
      this.inspections -= 1;
      this.inspectNext();
      this.commitNext();
    }
  }

  /** D-4, Q-20: only a certain photo goes to the gallery; a licence of another car is held. */
  private classify(item: QueuedFile, inspection: FileInspectionOut): void {
    const waiting = (destination: DraftFilePurpose, meterKm: number | null = null) =>
      this.update(item, { stage: "waiting", destination, meterKm });
    switch (inspection.kind) {
      case "gallery":
        return waiting("gallery");
      case "odometer":
        return waiting("odometer", inspection.mileage_km);
      case "document":
        return waiting("document");
      case "licence":
        if (inspection.plate_match === "mismatch") return this.update(item, { stage: "held", hold: "wrong_licence" });
        return waiting("document");
      case "uncertain":
        return this.update(item, { stage: "held", hold: "choose" });
    }
  }

  /** Files are stored in the order they were selected: one not yet identified holds back the
   * files after it, while one waiting for the seller does not. */
  private commitNext(): void {
    if (this.stopped || this.committing) return;
    const next = this.items.find((item) => item.entry.stage === "checking" || item.entry.stage === "waiting");
    if (next?.entry.stage === "waiting") void this.upload(next);
  }

  private async upload(item: QueuedFile): Promise<void> {
    const destination = item.entry.destination!;
    const code = fileProblem(item.file!, destination === "gallery" ? PHOTO_RULES : DOCUMENT_RULES);
    if (code) {
      this.update(item, { stage: "failed", problem: { status: 0, code, request_id: null } });
      return this.commitNext();
    }
    this.committing = true;
    this.update(item, { stage: "uploading", progress: 0, problem: null });
    try {
      const stored = await this.options.revision.write(async (expectedRevision) => {
        const operationId = this.operationFor(item, expectedRevision);
        const onProgress = (progress: number) => {
          if (this.isCurrent(item) && !item.removeRequested) this.update(item, { progress });
        };
        const answer = await uploadDraftFile(
          this.options.draftId, item.file!, destination, expectedRevision, operationId, onProgress,
        );
        return { revision: answer.revision, value: answer.file };
      });
      item.operation = null;
      if (!this.stopped) this.stored(item, stored);
    } catch (error) {
      if (!this.stopped) this.uploadFailed(item, problemOf(error));
    } finally {
      this.committing = false;
      this.commitNext();
    }
  }

  private stored(item: QueuedFile, file: StoredDraftFile): void {
    // A resumed entry for the same file, as a retried upload answers, is the same file.
    this.items = this.items.filter((other) => other === item || other.entry.fileId !== file.id);
    item.role = file.role;
    if (file.purpose === "gallery" && !this.galleryOrder.includes(file.id)) this.galleryOrder.push(file.id);
    this.update(item, { stage: "stored", progress: null, fileId: file.id });
    if (item.removeRequested) void this.deleteStored(item);
  }

  private uploadFailed(item: QueuedFile, problem: Problem): void {
    if (!isRetryable(problem)) item.operation = null;
    if (item.removeRequested) this.drop(item);
    else this.update(item, { stage: "failed", progress: null, problem });
  }

  private async deleteStored(item: QueuedFile): Promise<void> {
    this.update(item, { stage: "removing", problem: null });
    try {
      await this.options.revision.write(async (expectedRevision) => {
        const operationId = this.operationFor(item, expectedRevision);
        try {
          await deleteDraftFile(this.options.draftId, item.entry.fileId!, expectedRevision, operationId);
          return { revision: expectedRevision + 1, value: undefined };
        } catch (error) {
          // Already gone, as after a removal elsewhere: nothing changed on the server.
          if (problemOf(error).code === "draft_file_not_found") return { revision: expectedRevision, value: undefined };
          throw error;
        }
      });
      item.operation = null;
      if (!this.stopped) this.drop(item);
    } catch (error) {
      if (!this.stopped) this.update(item, { stage: "stored", problem: problemOf(error) });
    }
  }

  private operationFor(item: QueuedFile, revision: number): string {
    if (item.operation?.revision !== revision) item.operation = { id: newOperationId(), revision };
    return item.operation.id;
  }

  private changed(): void {
    this.publish();
    if (this.stopped) return;
    this.saveGalleryOrder();
    this.signalSettled();
  }

  private publish(): void {
    this.snapshot = this.items.map((item) => item.entry);
    for (const listener of this.listeners) listener();
  }

  /** The conversation asks for the km once files settle without a reading. Later, only a
   * changed reading is signalled again: a meter added, removed or contradicted. */
  private signalSettled(): void {
    if (!this.changedHere || this.items.some((item) => UNSETTLED.includes(item.entry.stage))) return;
    const reading = this.reading();
    if (reading === this.signalled) return;
    this.signalled = reading;
    this.onSettled(reading);
  }

  /** L-16: a reading counts only from a stored meter photo, when every stored meter agrees and
   * it is a possible total for this car. Conflicting or implausible readings give null. */
  private reading(): number | null {
    const readings = new Set(
      this.items
        .filter((item) => item.entry.stage === "stored" && item.entry.destination === "odometer")
        .flatMap((item) => (item.entry.meterKm === null ? [] : [item.entry.meterKm])),
    );
    if (readings.size !== 1) return null;
    const [km] = readings;
    const plausible = Number.isInteger(km) && km >= 0 && km <= MOST_KM && (this.lowestKm === null || km >= this.lowestKm);
    return plausible ? km : null;
  }

  /** The cover is the first exterior photo when the review has named one, else the first photo
   * selected. Only gallery files are ever in the order, so evidence never becomes the cover. */
  private saveGalleryOrder(): void {
    if (this.orderSaving || this.items.some((item) => BUSY.includes(item.entry.stage))) return;
    const gallery = this.items.filter((item) => item.entry.stage === "stored" && item.entry.destination === "gallery");
    const exterior = gallery.find((item) => item.role === "exterior");
    const ordered = exterior ? [exterior, ...gallery.filter((item) => item !== exterior)] : gallery;
    const order = ordered.map((item) => item.entry.fileId!);
    if (order.length < 2 || sameOrder(order, this.galleryOrder)) return;
    if (this.refusedOrder && sameOrder(order, this.refusedOrder)) return;
    this.orderSaving = true;
    this.options.revision
      .write(async (expectedRevision) => {
        const answer = await saveGalleryOrder(this.options.draftId, order, expectedRevision, newOperationId());
        return { revision: answer.revision, value: undefined };
      })
      .then(
        () => {
          this.galleryOrder = order;
        },
        // The server keeps the order the files arrived in; this order is not sent again.
        () => {
          this.refusedOrder = order;
        },
      )
      .finally(() => {
        this.orderSaving = false;
        if (!this.stopped) this.changed();
      });
  }
}
