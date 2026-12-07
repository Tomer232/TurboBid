import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";

/** The framed sentence that stands in for a list or a search with nothing in it. */
export function EmptyNotice({ children }: { children: ReactNode }) {
  return <Card className="block p-6">{children}</Card>;
}
