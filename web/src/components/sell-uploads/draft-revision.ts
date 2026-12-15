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

/** A version 4 UUID; `crypto.randomUUID` needs a secure context, which a demo address may lack. */
export function newOperationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
