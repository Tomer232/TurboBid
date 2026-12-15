import { problemOf } from "@/lib/api/request";

/** A write's answer: the draft's revision after it, and what the caller wants back. */
export interface Written<T> {
  revision: number;
  value: T;
}

/** PD-3: every write to one draft, one at a time, each expecting the revision the last one left.
 * 065B's conversation and 065D's uploads must share one of these, or they refuse each other. */
export interface DraftRevision {
  write<T>(send: (expectedRevision: number) => Promise<Written<T>>): Promise<T>;
}

// A draft changed elsewhere is reloaded and the write sent again, this many times in a row.
const MOST_CONFLICTS = 2;

/** Runs writes in the order they were asked for. A stale revision reloads the draft and sends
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

/** A version 4 UUID; `crypto.randomUUID` needs a secure context, which a demo address may lack. */
export function newOperationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
