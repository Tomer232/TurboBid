import { changeSellDraft, getSellDraft, startSellDraft } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Duration, ListingDestinationOut, Problem, SellDraftOut, SellDraftPatchIn } from "@/lib/api/types";

/** The terms the seller conversation collects for one car. */
export interface IntakeTerms {
  starting_price?: number;
  mileage?: number;
  reserve_price?: number;
  duration?: Duration;
}

export type TermField = keyof IntakeTerms;

export const TERM_FIELDS: TermField[] = ["starting_price", "mileage", "reserve_price", "duration"];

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

/** A version 4 UUID; `crypto.randomUUID` needs a secure context, which a demo address may lack. */
export function newOperationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isRetryable(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500 || problem.status === 429;
}

/** 065B: the private draft of one car, written one request at a time (PD-2, PD-3). Each request
 * carries an operation ID that a retry reuses, so a lost answer never saves twice; a stale
 * revision reloads the draft and sends the unsaved terms again. Once stopped (another car, or
 * the seller left), late answers change nothing. */
export class DraftWrites {
  intakeId: string | null = null;
  private revision = 0;
  private unsaved: IntakeTerms = {};
  private inFlight: SellDraftPatchIn | null = null;
  private startOperation: string | null = null;
  private starting = false;
  private conflicts = 0;
  private stopped = false;

  constructor(
    readonly plate: string,
    private readonly report: (outcome: WriteOutcome) => void,
  ) {}

  /** True while a request is on its way or a term waits to be saved. */
  get busy(): boolean {
    return this.starting || this.inFlight !== null || Object.keys(this.unsaved).length > 0;
  }

  /** True while `field` holds a value the server has not acknowledged. */
  isUnsaved(field: TermField): boolean {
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
  queue(change: IntakeTerms): void {
    if (this.stopped) return;
    this.unsaved = { ...this.unsaved, ...change };
    void this.flush();
  }

  /** Sends the failed request again, with its operation ID. */
  retry(): void {
    if (this.stopped) return;
    if (!this.intakeId) void this.start();
    else if (this.inFlight) void this.send(this.inFlight);
    else void this.flush();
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
    if (this.stopped || !this.intakeId || this.inFlight || Object.keys(this.unsaved).length === 0) return;
    const change = { ...this.unsaved, expected_revision: this.revision, operation_id: newOperationId() };
    this.inFlight = change;
    await this.send(change);
  }

  private async send(change: SellDraftPatchIn): Promise<void> {
    try {
      const draft = await changeSellDraft(this.intakeId!, change);
      if (this.stopped || this.inFlight !== change) return;
      this.inFlight = null;
      this.conflicts = 0;
      this.acknowledge(change, draft);
      this.report({ kind: "saved", draft });
      await this.flush();
    } catch (error) {
      if (this.stopped || this.inFlight !== change) return;
      await this.recover(problemOf(error));
    }
  }

  /** The terms the server now holds are no longer unsaved, unless a newer value replaced them. */
  private acknowledge(change: SellDraftPatchIn, draft: SellDraftOut): void {
    this.revision = draft.revision;
    const unsaved = { ...this.unsaved };
    for (const field of TERM_FIELDS) {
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
    void this.flush();
  }

  private async reloadAfterConflict(problem: Problem): Promise<void> {
    this.inFlight = null;
    this.conflicts += 1;
    if (this.conflicts > MOST_CONFLICTS) return this.report({ kind: "failed", problem });
    try {
      const found = await getSellDraft(this.intakeId!);
      if (this.stopped) return;
      if (found.kind === "listing") return this.end({ kind: "destination", destination: found });
      this.revision = found.revision;
      this.report({ kind: "saved", draft: found });
      await this.flush();
    } catch (error) {
      if (!this.stopped) this.report({ kind: "failed", problem: problemOf(error) });
    }
  }
}
