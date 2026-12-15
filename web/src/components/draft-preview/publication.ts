import { getSellerListing, submitListing } from "@/lib/api/listing-browser";
import { ApiError, apiRequest, jsonBody, problemOf, UNREACHABLE } from "@/lib/api/request";
import type { ListingDestinationOut, ListingStatus, Problem } from "@/lib/api/types";
import { newOperationId } from "@/components/sell-uploads/draft-revision";

/** DF-5: the draft becomes a private listing draft under the same ID. A retry with the same
 * operation ID answers that listing instead of converting again. */
export function completeSellDraft(
  draftId: string,
  body: { expected_revision: number; operation_id: string },
): Promise<ListingDestinationOut> {
  return apiRequest(`/api/listing/sell/drafts/${encodeURIComponent(draftId)}/complete`, {
    method: "POST",
    ...jsonBody(body),
  });
}

export interface PublicationCalls {
  complete: typeof completeSellDraft;
  submit: (listingId: string) => Promise<unknown>;
  readStatus: (listingId: string) => Promise<ListingStatus>;
  sleep: (milliseconds: number) => Promise<void>;
}

export const SERVER_CALLS: PublicationCalls = {
  complete: completeSellDraft,
  submit: submitListing,
  readStatus: async (listingId) => (await getSellerListing(listingId)).status,
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

export type PublicationState =
  /** Publish may be pressed; `listingId` is set when the draft is already a listing. */
  | { kind: "ready"; listingId: string | null }
  | { kind: "converting" }
  | { kind: "submitting"; listingId: string }
  /** Submitted; `slow` once the checks take longer than the card waits. */
  | { kind: "checking"; listingId: string; slow: boolean }
  | { kind: "live"; listingId: string }
  | { kind: "check_failed"; listingId: string }
  /** The draft changed after the seller approved it: Publish must be pressed again. */
  | { kind: "changed" }
  /** Refused, or no answer came; `listingId` is set once the draft is a listing. */
  | { kind: "failed"; listingId: string | null; problem: Problem };

export const POLL_INTERVAL_MS = 2_000;
// README budgets: submitted checks finish within 90 s at p95.
export const CHECK_WAIT_MS = 90_000;

// A listing in one of these was submitted already; check_failed is submitted again only by a click.
const IN_CHECKS_OR_LATER: ListingStatus[] = ["checking", "live", "closed"];

function unanswered(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500;
}

function convertedListing(problem: Problem): string | null {
  const destination = (problem as Problem & { destination?: ListingDestinationOut }).destination;
  return problem.code === "draft_converted" && destination ? destination.id : null;
}

/** 065E: Publish, pressed by the seller and only then. The draft is converted once and its
 * listing submitted once: a retry reuses the conversion's operation ID, and reads the listing's
 * status before submitting again, so a lost answer never makes a second auction. */
export class Publication {
  state: PublicationState = { kind: "ready", listingId: null };
  private listingId: string | null = null;
  private operation: { id: string; revision: number } | null = null;
  private submitTried = false;
  private busy = false;

  constructor(
    private readonly draftId: string,
    private readonly onChange: (state: PublicationState) => void,
    private readonly calls: PublicationCalls = SERVER_CALLS,
  ) {}

  /** Draft edits stop once a conversion may have started: the draft is then a listing. */
  get locked(): boolean {
    return this.listingId !== null || this.state.kind === "converting" ||
      (this.state.kind === "failed" && unanswered(this.state.problem));
  }

  /** On reload of a draft that is already a listing: shows where it is, and sends nothing. */
  async resume(listingId: string): Promise<void> {
    this.listingId = listingId;
    this.submitTried = true;
    const status = await this.calls.readStatus(listingId).catch(() => null);
    if (status !== null && IN_CHECKS_OR_LATER.includes(status)) return this.followChecks(listingId);
    this.set(status === "check_failed" ? { kind: "check_failed", listingId } : { kind: "ready", listingId });
  }

  /** The seller pressed Publish on the card showing `revision`. */
  async publish(revision: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const listingId = this.listingId ?? (await this.convert(revision));
      if (listingId) await this.submit(listingId);
    } finally {
      this.busy = false;
    }
  }

  private async convert(revision: number): Promise<string | null> {
    if (this.operation?.revision !== revision) this.operation = { id: newOperationId(), revision };
    this.set({ kind: "converting" });
    try {
      const destination = await this.calls.complete(this.draftId, {
        expected_revision: revision,
        operation_id: this.operation.id,
      });
      this.listingId = destination.id;
    } catch (error) {
      const problem = problemOf(error);
      this.listingId = convertedListing(problem);
      if (this.listingId) this.submitTried = true;
      if (!this.listingId) this.set(problem.code === "draft_changed" ? { kind: "changed" } : { kind: "failed", listingId: null, problem });
    }
    return this.listingId;
  }

  private async submit(listingId: string): Promise<void> {
    this.set({ kind: "submitting", listingId });
    const retry = this.submitTried;
    this.submitTried = true;
    try {
      // A retry sends nothing until the listing's status shows the last submit was not stored.
      const submitted = retry ? await this.alreadySubmitted(listingId) : false;
      if (submitted === null) throw new ApiError(UNREACHABLE);
      if (!submitted) await this.calls.submit(listingId);
    } catch (error) {
      const problem = problemOf(error);
      // A stored submit can lose its answer, and a second one is refused: only the status tells.
      const maybeStored = unanswered(problem) || problem.code === "invalid_transition";
      if (!(maybeStored && (await this.alreadySubmitted(listingId)))) return this.set({ kind: "failed", listingId, problem });
    }
    await this.followChecks(listingId);
  }

  /** Null when the status could not be read. */
  private async alreadySubmitted(listingId: string): Promise<boolean | null> {
    const status = await this.calls.readStatus(listingId).catch(() => null);
    return status === null ? null : IN_CHECKS_OR_LATER.includes(status);
  }

  private async followChecks(listingId: string): Promise<void> {
    this.set({ kind: "checking", listingId, slow: false });
    for (let waited = 0; waited < CHECK_WAIT_MS; waited += POLL_INTERVAL_MS) {
      const status = await this.calls.readStatus(listingId).catch(() => null);
      if (status === "live" || status === "closed") return this.set({ kind: "live", listingId });
      if (status === "check_failed") return this.set({ kind: "check_failed", listingId });
      await this.calls.sleep(POLL_INTERVAL_MS);
    }
    this.set({ kind: "checking", listingId, slow: true });
  }

  private set(state: PublicationState): void {
    this.state = state;
    this.onChange(state);
  }
}
