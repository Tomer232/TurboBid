import type { ComponentProps, ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface RowCardProps extends ComponentProps<"li"> {
  /** The card's own classes, for how its parts line up. */
  cardClassName?: string;
}

/** One list item drawn as a slim card, its parts spread to both ends: a file, a document's
 * check, a nudge. */
export function RowCard({ cardClassName, children, ...item }: RowCardProps) {
  return (
    <li {...item}>
      <Card className={cn("flex-row justify-between border-line-strong px-4 py-2.5", cardClassName)}>{children}</Card>
    </li>
  );
}

/** The text side of a file's row: its name, then what is known about it. */
export function FileRowBody({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">{children}</div>;
}
