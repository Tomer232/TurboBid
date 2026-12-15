import { problemOf } from "@/lib/api/request";
import type { DraftRevision, Written } from "@/components/sell-uploads/draft-revision";

// A draft changed elsewhere is reloaded and the write sent again, this many times in a row.
const MOST_CONFLICTS = 2;

/** Test support for 065D: a DraftRevision without the conversation's DraftWrites. Runs writes
 * in the order they were asked for. A stale revision reloads the draft and sends
 * the write again with the new one; any other failure goes back to the caller. */
export class SerialDraftRevision implements DraftRevision {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private revision: number,
    private readonly reload: () => Promise<number>,
  ) {}

  write<T>(send: (expectedRevision: number) => Promise<Written<T>>): Promise<T> {
    const run = this.queue.then(() => this.attempt(send, 0));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async attempt<T>(send: (expectedRevision: number) => Promise<Written<T>>, conflicts: number): Promise<T> {
    try {
      const written = await send(this.revision);
      this.revision = written.revision;
      return written.value;
    } catch (error) {
      if (problemOf(error).code !== "draft_changed" || conflicts >= MOST_CONFLICTS) throw error;
      this.revision = await this.reload();
      return this.attempt(send, conflicts + 1);
    }
  }
}
