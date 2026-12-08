import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { SellDraft } from "@/lib/api/types";

/** The rows a list of values ends with, such as the title and description of a summary. */
export type ValueRow = [label: string, value: ReactNode];

interface DraftValuesProps {
  draft: SellDraft;
  /** Rows before the draft's own: the car's name. */
  before?: ValueRow[];
  after?: ValueRow[];
}

/** SW-8, SW-10: the values the chat has for a car, each worded and formatted for the page.
 * A value not given yet is left out; the reserve, being optional, says "none". */
export function DraftValues({ draft, before = [], after = [] }: DraftValuesProps) {
  const t = useTranslations();
  const formats = useFormats();
  const price = (shekels: number | undefined) => shekels !== undefined && <Ltr>{formats.price(shekels)}</Ltr>;

  const rows: ValueRow[] = [
    ...before,
    [t("sell_chat.values.plate"), draft.plate && <Ltr>{draft.plate}</Ltr>],
    [
      t("sell_chat.values.mileage"),
      draft.mileage !== undefined && t.rich("units.km", { km: formats.number(draft.mileage), ...BIDI_TAGS }),
    ],
    [t("sell_chat.values.starting_price"), price(draft.starting_price)],
    [t("sell_chat.values.reserve_price"), price(draft.reserve_price) || t("sell_chat.reserve_none")],
    [t("sell_chat.values.duration"), draft.duration && t(`sell.durations.${draft.duration}`)],
    ...after,
  ];

  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2 gap-x-4">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className="flex flex-col">
            <dt className="type-body-sm text-ink-muted">{label}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
