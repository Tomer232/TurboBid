import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats, type Formats } from "@/i18n/format";
import type { FindFilters } from "@/lib/api/types";
import styles from "./find.module.css";

interface Chip {
  filter: keyof FindFilters;
  label: ReactNode;
}

/** One chip per filter that was set, in F-1's order. A list of values reads as "any of". */
function chipsOf(filters: FindFilters, t: ReturnType<typeof useTranslations>, formats: Formats): Chip[] {
  const { max_price, min_year, body_type, fuel, gearbox, min_seats, make, no_red, green } = filters;
  const chips: Chip[] = [];
  if (max_price != null) {
    chips.push({ filter: "max_price", label: t.rich("find.chips.max_price", { price: formats.price(max_price), ...BIDI_TAGS }) });
  }
  if (min_year != null) chips.push({ filter: "min_year", label: t.rich("find.chips.min_year", { year: min_year, ...BIDI_TAGS }) });
  if (body_type?.length) {
    chips.push({ filter: "body_type", label: formats.alternatives(body_type.map((type) => t(`enums.body_type.${type}`))) });
  }
  if (fuel?.length) chips.push({ filter: "fuel", label: formats.alternatives(fuel.map((kind) => t(`enums.fuel.${kind}`))) });
  if (gearbox) chips.push({ filter: "gearbox", label: t(`enums.gearbox.${gearbox}`) });
  if (min_seats != null) chips.push({ filter: "min_seats", label: t("find.chips.min_seats", { count: min_seats }) });
  if (make) chips.push({ filter: "make", label: t.rich("find.chips.make", { make, ...BIDI_TAGS }) });
  if (no_red) chips.push({ filter: "no_red", label: t("find.chips.no_red") });
  if (green?.length) {
    chips.push({ filter: "green", label: t("find.chips.green", { badges: formats.list(green.map((badge) => t(`badges.${badge}`))) }) });
  }
  return chips;
}

interface FilterChipsProps {
  filters: FindFilters;
  onRemove: (filter: keyof FindFilters) => void;
}

/** FC-2, HM-14, HM-15: the filters the API applied, as chips in the page's language, each
 * with a remove control named after its chip. Nothing when no filter was set. */
export function FilterChips({ filters, onRemove }: FilterChipsProps) {
  const t = useTranslations();
  const formats = useFormats();
  const id = useId();
  const chips = chipsOf(filters, t, formats);
  if (chips.length === 0) return null;

  return (
    <>
      <p id={`${id}-label`} className="type-label">
        {t("find.searched_for")}
      </p>
      <span id={`${id}-remove`} hidden>
        {t("find.remove_filter")}
      </span>
      <ul className={styles.chips} aria-labelledby={`${id}-label`}>
        {chips.map(({ filter, label }) => (
          <li key={filter} className={`${styles.chip} type-body-sm`} data-filter={filter}>
            <span id={`${id}-${filter}`}>{label}</span>
            <button
              type="button"
              className={styles.removeChip}
              aria-labelledby={`${id}-remove ${id}-${filter}`}
              onClick={() => onRemove(filter)}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
