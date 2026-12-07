import type { ReactNode } from "react";

/** The one reading-width column of the signed-in pages: my listings, my bids, sell, and a
 * listing as its seller sees it. */
export function AccountPage({ children }: { children: ReactNode }) {
  return <div className="flex max-w-reading flex-col gap-6 px-4 pt-6 pb-12">{children}</div>;
}
