import { Check, Circle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { StatusReason } from "@/lib/api/types";
import { CheckFailed } from "./CheckFailed";

interface ChecklistItem {
  label: string;
  done: boolean;
  /** "required" or "recommended"; the last step has neither. */
  weight?: "required" | "recommended";
}

function ChecklistRow({ item }: { item: ChecklistItem }) {
  const t = useTranslations("seller.draft_strip");
  const Icon = item.done ? Check : Circle;
  return (
    <li className="flex items-center gap-2" data-done={item.done}>
      <Icon aria-hidden="true" size={16} strokeWidth={1.5} className={item.done ? "text-verified" : "text-ink-muted"} />
      <span>
        {item.label}
        <span className="sr-only"> ({item.done ? t("done") : t("to_do")})</span>
      </span>
      {item.weight && (
        <Badge className="px-1 py-0 text-ink-muted">{t(item.weight)}</Badge>
      )}
    </li>
  );
}

interface DraftStripProps {
  status: "draft" | "check_failed";
  /** Why the last check failed, for a `check_failed` listing. */
  reason: StatusReason | null;
  hasPhoto: boolean;
  /** L-14: the registry has no mileage, so an odometer photo backs the seller's. */
  needsOdometerPhoto: boolean;
  hasOdometerPhoto: boolean;
  /** 056J2: every photo passed its review; undefined without gallery reviews. */
  photosPassed?: boolean;
}

/** W-12, WS-6: a listing buyers cannot see yet says so, and lists what it still needs before
 * it can go live. A failed check keeps the strip, with its reason. A card, not a flag: nothing
 * is wrong with a draft. */
export function DraftStrip({ status, reason, hasPhoto, needsOdometerPhoto, hasOdometerPhoto, photosPassed }: DraftStripProps) {
  const t = useTranslations("seller.draft_strip");
  const items: ChecklistItem[] = [
    { label: t("photo"), done: hasPhoto, weight: "required" },
    ...(photosPassed === undefined ? [] : [{ label: t("photos_passed"), done: photosPassed, weight: "required" as const }]),
    ...(needsOdometerPhoto
      ? [{ label: t("odometer_photo"), done: hasOdometerPhoto, weight: "recommended" as const }]
      : []),
    { label: t("submit"), done: false },
  ];
  return (
    <Card role="region" aria-labelledby="draft-strip-heading" className="gap-2 border-ink p-4">
      <div>
        <h2 id="draft-strip-heading" className="type-body">
          <strong>{t(status)}</strong>
        </h2>
        <p className="text-ink-muted">{t("hidden")}</p>
      </div>
      {status === "check_failed" && <CheckFailed reason={reason} />}
      <h3 id="draft-checklist-heading" className="type-label">
        {t("checklist")}
      </h3>
      <ol className="flex flex-col gap-2" aria-labelledby="draft-checklist-heading">
        {items.map((item) => (
          <ChecklistRow key={item.label} item={item} />
        ))}
      </ol>
    </Card>
  );
}
