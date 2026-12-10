import type { ReactNode } from "react";

// RV-10: the header's wordmark, set large: condensed italic capitals, "Bid" in vermilion.
const LOGO =
  "font-wordmark text-[clamp(120px,16vw,236px)] leading-none font-extrabold tracking-[-0.05em] whitespace-nowrap text-ink italic";

/** The sign-in and sign-up pages: the form in a narrow column, the TurboBid logo beside it
 * from 1,000px. */
export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-12 px-4 py-12 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-stretch">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-6 lg:mx-0">{children}</div>
      <div className="grid min-h-[520px] place-items-center overflow-hidden max-lg:hidden">
        <p role="img" aria-label="TurboBid" lang="en" dir="ltr" className={LOGO}>
          Turbo<span className="text-brand">Bid</span>
        </p>
      </div>
    </div>
  );
}
