import type { ReactNode } from "react";

/** A section's heading with its links or tools at the inline end, wrapping under it when the
 * line is short. */
export function SectionHeading({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">{children}</div>;
}
