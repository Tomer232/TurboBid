import type { ReactNode } from "react";
import { ConceptArtwork } from "@/components/brand/ConceptArtwork";

/** The sign-in and sign-up pages: the form in a narrow column, the concept artwork beside it
 * from 1,000px. */
export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-12 px-4 py-12 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-stretch">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-6 lg:mx-0">{children}</div>
      <ConceptArtwork className="min-h-[520px] rounded-[2px] max-lg:hidden" />
    </div>
  );
}
