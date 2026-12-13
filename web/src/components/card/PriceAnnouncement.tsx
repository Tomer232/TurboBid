import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";

/** 056 Demo G: the polite announcement of a car's newly accepted price, in the page's language.
 * It is on the page before any bid arrives, so the first change is heard, and it changes only
 * with a new price, so a repeat or a replay is never spoken twice. */
export function PriceAnnouncement({ name, price }: { name: string; price: number | null }) {
  const t = useTranslations("card");
  const formats = useFormats();
  return (
    // A live region, not a status: the page's own status line stays the only one.
    <span aria-live="polite" aria-atomic="true" className="sr-only">
      {price === null ? "" : `${name}: ${t("current_price")} ${formats.price(price)}`}
    </span>
  );
}
