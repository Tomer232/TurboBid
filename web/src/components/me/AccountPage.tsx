import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface AccountPageProps {
  /** 061G: My bids and My listings use the Paper canvas's 960px column for their figure rows. */
  wide?: boolean;
  children: ReactNode;
}

/** The one column of the signed-in pages, reading width unless `wide`. */
export function AccountPage({ wide = false, children }: AccountPageProps) {
  return <div className={cn("flex flex-col gap-6 px-4 pt-6 pb-12", wide ? "max-w-[960px]" : "max-w-reading")}>{children}</div>;
}
