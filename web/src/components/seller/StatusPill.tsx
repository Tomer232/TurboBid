import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";
import type { ListingStatus } from "@/lib/api/types";

/** A draft reads like checking: nothing has been judged yet. */
const STATUS_TINT = {
  draft: "neutral",
  checking: "neutral",
  closed: "neutral",
  live: "verified",
  check_failed: "flag",
} as const satisfies Record<ListingStatus, ComponentProps<typeof Badge>["variant"]>;

/** A listing's status in words on its tint (design README, Status pill). */
export function StatusPill({ status }: { status: ListingStatus }) {
  const t = useTranslations("listing_status");
  const tint = STATUS_TINT[status];
  return (
    <Badge variant={tint} className={tint === "neutral" ? "text-ink-muted" : undefined} data-status={status}>
      {t(status)}
    </Badge>
  );
}
