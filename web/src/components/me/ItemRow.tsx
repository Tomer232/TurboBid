import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";

interface ItemRowProps {
  href: string;
  title: ReactNode;
  /** Where the item stands, as a pill beside its title. */
  status: ReactNode;
  children: ReactNode;
}

/** One row of my listings or my bids: its title as a link, its status, then its details. */
export function ItemRow({ href, title, status, children }: ItemRowProps) {
  return (
    <li>
      <Card className="gap-2 rounded-none border-0 border-t border-ink bg-transparent px-0 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2 gap-x-4">
          <Link href={href} dir="auto" className="foreign font-semibold wrap-anywhere">
            {title}
          </Link>
          {status}
        </div>
        {children}
      </Card>
    </li>
  );
}

/** What my listings or my bids say when there is nothing in them. */
export function EmptyItems({ children }: { children: ReactNode }) {
  return (
    <Card className="p-6">
      <p>{children}</p>
    </Card>
  );
}
