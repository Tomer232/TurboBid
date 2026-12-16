import { changeSellDraft, deleteSellDraft, getSellDraft, startSellDraft } from "@/lib/api/listing-browser";
import { ApiError, problemOf } from "@/lib/api/request";
import type { DraftFileOut, Duration, ListingDestinationOut, LocalizedText, Problem, SellDraftOut, SellDraftPatchIn } from "@/lib/api/types";
import { newOperationId, type DraftRevision, type Written } from "@/components/sell-uploads/draft-revision";

/** The terms the seller conversation collects for one car. */
export interface IntakeTerms {
  starting_price?: number;
  mileage?: number;
  reserve_price?: number;
  duration?: Duration;
}

export type TermField = keyof IntakeTerms;

/** Terms to save; null clears one, as when the meter a reading came from is removed. */
export type TermChange = { [Field in TermField]?: IntakeTerms[Field] | null };

export const TERM_FIELDS: TermField[] = ["starting_price", "mileage", "reserve_price", "duration"];

/** 065E: terms with the listing's copy, saved as one revision. */
export interface DraftChange extends TermChange {
  title_overrides?: { he?: string | null; en?: string | null };
  description?: LocalizedText;
}

const CHANGE_FIELDS: (keyof DraftChange)[] = [...TERM_FIELDS, "title_overrides", "description"];

/** What became of a write, for the conversation to show. */
export type WriteOutcome =
  /** The draft as the server holds it now, after a start, a save or a reload. */
  | { kind: "saved"; draft: SellDraftOut }
  /** The car is already the seller's listing, or the draft became one. */
  | { kind: "destination"; destination: ListingDestinationOut }
  /** The server refused a value (`field`), or the car itself (`field` null). */
  | { kind: "refused"; field: TermField | null; problem: Problem }
  /** Saving drafts is switched off (the rollback switch). */
  | { kind: "disabled" }
  /** The session ended: nothing more is written until sign-in. */
  | { kind: "sign_in" }
  /** No answer, or a server failure: `retry` sends the same request again. */
  | { kind: "failed"; problem: Problem };

// A draft changed elsewhere is reloaded and the change sent again, this many times in a row.
const MOST_CONFLICTS = 2;

const FIELD_OF_CODE: Record<string, TermField> = {
  starting_price_too_low: "starting_price",
  starting_price_too_high: "starting_price",
  reserve_price_too_high: "reserve_price",
  reserve_below_start: "reserve_price",
  mileage_below_registry: "mileage",
};

function isRetryable(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500 || problem.status === 429;
}

/** 065B: the private draft of one car, written one request at a time (PD-2, PD-3). Each request
 * carries an operation ID that a retry reuses, so a lost answer never saves twice; a stale
 * revision reloads the draft and sends the unsaved terms again. Once stopped (another car, or
 * the seller left), late answers change nothing. 065D's file writes take their turn here too,
 * between term changes, so neither sends a revision the other has already used. */
export class DraftWrites implements DraftRevision {
  intakeId: string | null = null;
  private revision = 0;
  private unsaved: DraftChange = {};
  /** 065E: copy being written to go with the queued terms; they wait for it. */
  private held = 0;
  private inFlight: SellDraftPatchIn | null = null;
  private startOperation: string | null = null;
  private deleteOperation: string | null = null;
  private starting = false;
  private conflicts = 0;
  /** Recovering from conflicts gave up: unsaved terms wait for the seller's retry. */
  private waitingForRetry = false;
  private stopped = false;
  /** A term change, with any reload it needs, is on its way. */
  private patching = false;
  private fileWriting = false;
  private fileWrites: Promise<unknown> = Promise.resolve();
  /** A file write waiting for the term change on its way. */
  private waitingFile: (() => void) | null = null;

  constructor(
    readonly plate: string,
    private readonly report: (outcome: WriteOutcome) => void,
  ) {}

  /** True while a request is on its way or a term waits to be saved. */
  get busy(): boolean {
    return this.starting || this.held > 0 || this.inFlight !== null || Object.keys(this.unsaved).length > 0;
  }

  /** The draft's revision as the last write or read left it. */
  get currentRevision(): number {
    return this.revision;
  }

  /** True while `field` holds a value the server has not acknowledged. */
  isUnsaved(field: keyof DraftChange): boolean {
    return field in this.unsaved;
  }

  stop(): void {
    this.stopped = true;
  }

  /** PD-2: starts the car's draft, or resumes the seller's own draft or listing for it. */
  async start(): Promise<void> {
    if (this.stopped || this.starting || this.intakeId) return;
    this.startOperation ??= newOperationId();
    this.starting = true;
    try {
      const found = await startSellDraft(this.plate, this.startOperation);
      if (this.stopped) return;
      this.starting = false;
      if (found.kind === "listing") return this.end({ kind: "destination", destination: found });
      this.intakeId = found.id;
      this.revision = found.revision;
      this.report({ kind: "saved", draft: found });
      await this.flush();
    } catch (error) {
      this.starting = false;
      if (!this.stopped) this.refuseStart(problemOf(error));
    }
  }

  /** Terms to save; a later value for a field replaces one not sent yet. */
  queue(change: DraftChange): void {
    if (this.stopped) return;
    this.unsaved = {
      ...this.unsaved, ...change,
      ...(change.title_overrides && { title_overrides: { ...this.unsaved.title_overrides, ...change.title_overrides } }),
    };
    void this.flush();
  }

  /** 065E: holds queued changes until `addition` answers, then sends them with what it adds,
   * so a term and the copy written for it land in one revision. */
  async together(addition: () => Promise<DraftChange>): Promise<void> {
    this.held += 1;
    try {
      const added = await addition();
      if (!this.stopped) this.unsaved = { ...this.unsaved, ...added };
    } finally {
      this.held -= 1;
      void this.flush();
    }
  }

  /** Sends the failed request again, with its operation ID. */
  retry(): void {
    if (this.stopped) return;
    this.waitingForRetry = false;
    this.conflicts = 0;
    // A file being written goes first; the failed change follows it at the new revision.
    if (this.fileWriting) void this.fileWrites.then(() => this.retry());
    else if (!this.intakeId) void this.start();
    else if (this.inFlight) {
      const change = this.inFlight;
      void this.patch(() => this.send(change));
    } else void this.flush();
  }

  /** 065D: one file write, after the term change on its way and before the next one. A stale
   * revision reloads the draft and sends the write again with the new one. */
  write<T>(send: (expectedRevision: number) => Promise<Written<T>>): Promise<T> {
    const turn = this.fileWrites.then(() => this.fileTurn(send));
    this.fileWrites = turn.catch(() => undefined);
    return turn;
  }

  /** 065D: the draft's files as the server holds them now, read in turn with the writes. The
   * conversation adopts the fresh draft, so the listing card (E) sees the same files. */
  async refresh(): Promise<DraftFileOut[]> {
    const draft = await this.write(async () => {
      const found = await getSellDraft(this.intakeId!);
      if (found.kind === "listing") {
        if (!this.stopped) this.end({ kind: "destination", destination: found });
        throw new ApiError({ status: 409, code: "draft_converted", request_id: null });
      }
      return { revision: found.revision, value: found };
    });
    if (!this.stopped) this.report({ kind: "saved", draft });
    return draft.files ?? [];
  }

  /** PD-4: deletes the draft for good, in turn after the writes on their way, at the revision they
   * leave. A stale revision reloads the draft and tries again; a retry reuses the operation ID.
   * True once the draft is gone (already gone counts); false when it became a listing, which is
   * reported as a destination. Nothing is written after either. Other failures are thrown and
   * leave the draft as it was. */
  async delete(): Promise<boolean> {
    const operationId = (this.deleteOperation ??= newOperationId());
    try {
      return await this.write(async (expectedRevision) => {
        await deleteSellDraft(this.intakeId!, expectedRevision, operationId);
        // Stopped before this turn ends, so nothing queued behind it is sent to a deleted draft.
        this.stopped = true;
        return { revision: expectedRevision, value: true };
      });
    } catch (error) {
      const problem = problemOf(error);
      if (problem.status === 404) {
        this.stopped = true;
        return true;
      }
      const destination = (problem as Problem & { destination?: ListingDestinationOut }).destination;
      if (problem.code === "draft_converted" && destination) {
        this.end({ kind: "destination", destination });
        return false;
      }
      // A reload found the listing and reported it, or the writes ended meanwhile.
      if (this.stopped) return false;
      throw error;
    }
  }

  private async fileTurn<T>(send: (expectedRevision: number) => Promise<Written<T>>): Promise<T> {
    if (this.patching) await new Promise<void>((resume) => (this.waitingFile = resume));
    // Another car, or the seller left, while this write waited: the old draft stays as it is.
    if (this.stopped) throw new ApiError({ status: 0, code: "draft_writes_stopped", request_id: null });
    this.fileWriting = true;
    try {
      return await this.sendFile(send, 0);
    } finally {
      this.fileWriting = false;
      void this.flush();
    }
  }

  private async sendFile<T>(send: (expectedRevision: number) => Promise<Written<T>>, conflicts: number): Promise<T> {
    try {
      const written = await send(this.revision);
      this.revision = written.revision;
      return written.value;
    } catch (error) {
      if (this.stopped || problemOf(error).code !== "draft_changed" || conflicts >= MOST_CONFLICTS) throw error;
      const found = await getSellDraft(this.intakeId!);
      if (this.stopped) throw error;
      if (found.kind === "listing") {
        this.end({ kind: "destination", destination: found });
        throw error;
      }
      this.revision = found.revision;
      this.report({ kind: "saved", draft: found });
      return this.sendFile(send, conflicts + 1);
    }
  }

  /** One term change on its way, with any reload it needs. A waiting file write goes next. */
  private async patch(run: () => Promise<void>): Promise<void> {
    this.patching = true;
    try {
      await run();
    } finally {
      this.patching = false;
      const resume = this.waitingFile;
      this.waitingFile = null;
      if (resume) resume();
      else await this.flush();
    }
  }

  private refuseStart(problem: Problem): void {
    if (problem.code === "draft_writes_disabled") this.end({ kind: "disabled" });
    else if (problem.status === 401) this.end({ kind: "sign_in" });
    else if (isRetryable(problem)) this.report({ kind: "failed", problem });
    else this.end({ kind: "refused", field: null, problem });
  }

  private end(outcome: WriteOutcome): void {
    this.stopped = true;
    this.report(outcome);
  }

  private async flush(): Promise<void> {
    if (this.stopped || this.waitingForRetry || this.held > 0 || !this.intakeId || this.inFlight || this.patching || this.fileWriting) {
      return;
    }
    if (Object.keys(this.unsaved).length === 0) return;
    const change = { ...this.unsaved, expected_revision: this.revision, operation_id: newOperationId() };
    this.inFlight = change;
    await this.patch(() => this.send(change));
  }

  private async send(change: SellDraftPatchIn): Promise<void> {
    try {
      const draft = await changeSellDraft(this.intakeId!, change);
      if (this.stopped || this.inFlight !== change) return;
      this.inFlight = null;
      this.conflicts = 0;
      this.acknowledge(change, draft);
      this.report({ kind: "saved", draft });
    } catch (error) {
      if (this.stopped || this.inFlight !== change) return;
      await this.recover(problemOf(error));
    }
  }

  /** The terms the server now holds are no longer unsaved, unless a newer value replaced them. */
  private acknowledge(change: SellDraftPatchIn, draft: SellDraftOut): void {
    this.revision = draft.revision;
    const unsaved = { ...this.unsaved };
    for (const field of CHANGE_FIELDS) {
      if (field in change && unsaved[field] === change[field]) delete unsaved[field];
    }
    this.unsaved = unsaved;
  }

  private async recover(problem: Problem): Promise<void> {
    if (problem.code === "draft_changed") return this.reloadAfterConflict(problem);
    if (problem.code === "draft_converted") {
      const destination = (problem as Problem & { destination?: ListingDestinationOut }).destination;
      this.inFlight = null;
      return destination ? this.end({ kind: "destination", destination }) : this.end({ kind: "failed", problem });
    }
    if (problem.code === "draft_writes_disabled" || problem.status === 401) {
      this.inFlight = null;
      return this.refuseStart(problem);
    }
    if (isRetryable(problem)) return this.report({ kind: "failed", problem });
    this.refuseChange(problem);
  }

  /** PD-3: a refused value leaves the draft as it was; the other terms go again without it. */
  private refuseChange(problem: Problem): void {
    this.inFlight = null;
    const field = FIELD_OF_CODE[problem.code] ?? null;
    const unsaved = { ...this.unsaved };
    if (field) delete unsaved[field];
    this.unsaved = field ? unsaved : {};
    this.report({ kind: "refused", field, problem });
  }

  private async reloadAfterConflict(problem: Problem): Promise<void> {
    this.inFlight = null;
    this.conflicts += 1;
    if (this.conflicts > MOST_CONFLICTS) return this.giveUp(problem);
    try {
      const found = await getSellDraft(this.intakeId!);
      if (this.stopped) return;
      if (found.kind === "listing") return this.end({ kind: "destination", destination: found });
      this.revision = found.revision;
      this.report({ kind: "saved", draft: found });
    } catch (error) {
      if (!this.stopped) this.giveUp(problemOf(error));
    }
  }

  private giveUp(problem: Problem): void {
    this.waitingForRetry = true;
    this.report({ kind: "failed", problem });
  }
}
