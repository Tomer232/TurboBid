import { problemOf } from "@/lib/api/request";
import type { DraftFileOut } from "@/lib/api/types";
import { saveGalleryOrder } from "./draft-files-api";
import { newOperationId, type DraftRevision } from "./draft-revision";

/** `settling` while the order or the review is still on its way, `failed` once it gave up: both
 * keep the listing from being published (E). */
export type OrderingState = "settled" | "settling" | "failed";

export interface GalleryOrderingOptions {
  draftId: string;
  revision: DraftRevision;
  /** The draft's files as the server holds them now, read in turn with the other writes. */
  readFiles: () => Promise<DraftFileOut[]>;
  /** The gallery order of a resumed draft. */
  resumedOrder: string[];
  onChange: () => void;
  /** How long to wait before reading the review again; replaced in tests. */
  wait?: (ms: number) => Promise<void>;
}

/** The review of a new set settles after a few seconds; a slow one is read again this often. */
const REVIEW_POLL_MS = 2_000;
const MOST_REVIEW_POLLS = 30;
const MOST_READ_FAILURES = 3;
const REVIEW_PENDING = new Set(["queued", "reviewing"]);
/** 059G: the review names the car's outside as `reference` or `exterior`; either may be the cover. */
const COVER_ROLES = new Set(["reference", "exterior"]);

function sameOrder(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function waitFor(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** 065D: the gallery order after a batch of files. First the order the files were selected in,
 * then, once the review has named the car's outside, the first accepted outside photo as cover.
 * It never moves a cover the seller already had or chose: a resumed cover, or any order the
 * server holds that this queue did not write. Each batch places the cover at most once. */
export class GalleryOrdering {
  state: OrderingState = "settled";
  /** The gallery order the server holds, as far as this queue knows. */
  private knownOrder: string[];
  /** The files this session added: only a cover among them may be replaced. */
  private readonly addedHere = new Set<string>();
  private deliberate = false;
  private batch = 0;
  private stopped = false;
  private selectionOrder: string[] = [];

  constructor(private readonly options: GalleryOrderingOptions) {
    this.knownOrder = [...options.resumedOrder];
  }

  stop(): void {
    this.stopped = true;
  }

  uploaded(fileId: string): void {
    this.addedHere.add(fileId);
    if (!this.knownOrder.includes(fileId)) this.knownOrder.push(fileId);
  }

  removed(fileId: string): void {
    this.knownOrder = this.knownOrder.filter((id) => id !== fileId);
  }

  /** A batch of files settled: `selectionOrder` is every gallery file in the order selected. */
  arrange(selectionOrder: string[]): void {
    this.selectionOrder = selectionOrder;
    void this.run(++this.batch);
  }

  /** Tries the last batch again after it failed. */
  retry(): void {
    if (this.state === "failed") void this.run(++this.batch);
  }

  private isCurrent(batch: number): boolean {
    return !this.stopped && batch === this.batch;
  }

  private setState(state: OrderingState): void {
    this.state = state;
    this.options.onChange();
  }

  private async run(batch: number): Promise<void> {
    this.setState("settling");
    try {
      if (!(await this.read(batch))) return;
      if (!this.deliberate && !this.coverIsSellers()) await this.save(this.inSelectionOrder());
      const files = await this.reviewedFiles(batch);
      if (!files) return;
      const cover = this.coverOrder(files);
      if (cover) {
        await this.save(cover);
        // The preview must show the new first photo before the seller can approve it.
        if (!(await this.read(batch))) return;
      }
      if (this.isCurrent(batch)) this.setState("settled");
    } catch {
      if (this.isCurrent(batch)) this.setState("failed");
    }
  }

  /** Whether the cover predates this session, so only the seller moves it. */
  private coverIsSellers(): boolean {
    const [cover] = this.knownOrder;
    return cover !== undefined && !this.addedHere.has(cover);
  }

  /** The server's gallery in the order the files were selected; files it holds that this
   * session never saw keep their place after them. */
  private inSelectionOrder(): string[] {
    const held = new Set(this.knownOrder);
    const selected = this.selectionOrder.filter((id) => held.has(id));
    return [...selected, ...this.knownOrder.filter((id) => !selected.includes(id))];
  }

  private async save(order: string[]): Promise<void> {
    if (order.length < 2 || sameOrder(order, this.knownOrder)) return;
    await this.options.revision.write(async (expectedRevision) => {
      const answer = await saveGalleryOrder(this.options.draftId, order, expectedRevision, newOperationId());
      return { revision: answer.revision, value: undefined };
    });
    this.knownOrder = order;
  }

  /** The server's files, read again after a short wait when the read fails; null when the batch
   * is no longer current. */
  private async read(batch: number): Promise<DraftFileOut[] | null> {
    const wait = this.options.wait ?? waitFor;
    for (let failures = 1; ; failures += 1) {
      try {
        const files = await this.options.readFiles();
        if (!this.isCurrent(batch)) return null;
        this.notice(files);
        return files;
      } catch (error) {
        if (failures >= MOST_READ_FAILURES || problemOf(error).status === 404) throw error;
        await wait(REVIEW_POLL_MS);
        if (!this.isCurrent(batch)) return null;
      }
    }
  }

  /** The files once the review has decided every photo; null when the batch is no longer current. */
  private async reviewedFiles(batch: number): Promise<DraftFileOut[] | null> {
    const wait = this.options.wait ?? waitFor;
    for (let poll = 0; poll < MOST_REVIEW_POLLS; poll += 1) {
      const files = await this.read(batch);
      if (!files) return null;
      const reviewing = files.some((file) => file.purpose === "gallery" && REVIEW_PENDING.has(file.status));
      if (!reviewing) return files;
      await wait(REVIEW_POLL_MS);
      if (!this.isCurrent(batch)) return null;
    }
    throw new Error("gallery review still pending");
  }

  /** An order on the server that this queue did not write is the seller's own choice. */
  private notice(files: DraftFileOut[]): void {
    const serverOrder = files
      .filter((file) => file.purpose === "gallery")
      .sort((first, second) => first.position - second.position)
      .map((file) => file.id);
    if (!sameOrder(serverOrder, this.knownOrder)) this.deliberate = true;
    this.knownOrder = serverOrder;
  }

  /** The order with the first accepted outside photo first, or null to leave it as it is. */
  private coverOrder(files: DraftFileOut[]): string[] | null {
    if (this.deliberate || this.coverIsSellers()) return null;
    const byId = new Map(files.map((file) => [file.id, file]));
    const candidate = this.knownOrder.find((id) => {
      const file = byId.get(id);
      return file?.status === "accepted" && COVER_ROLES.has(file.role);
    });
    if (!candidate || candidate === this.knownOrder[0]) return null;
    return [candidate, ...this.knownOrder.filter((id) => id !== candidate)];
  }
}
