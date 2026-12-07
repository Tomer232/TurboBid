import type { ReactNode } from "react";

interface SellerSectionProps {
  headingId: string;
  heading: string;
  children: ReactNode;
}

/** A titled part of the seller's page: photos, documents, the check's progress, nudges. */
export function SellerSection({ headingId, heading, children }: SellerSectionProps) {
  return (
    <section className="flex flex-col gap-2" aria-labelledby={headingId}>
      <h2 id={headingId} className="type-h2">
        {heading}
      </h2>
      {children}
    </section>
  );
}
