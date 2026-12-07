import type { ReactNode } from "react";

/** The narrow, centred column of the sign-in and sign-up pages. */
export function AuthPage({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex max-w-[420px] flex-col gap-6 px-4 py-12">{children}</div>;
}
