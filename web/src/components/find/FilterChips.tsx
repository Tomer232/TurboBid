import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats, type Formats } from "@/i18n/format";
import { Button } from "@/components/ui/button";
import { BADGE_ORDER, type FindFilters, type FindGuidance, type Fuel } from "@/lib/api/types";
import { FAMILY_CAR_SEATS, fuelNames } from "@/lib/find-summary";

// A filter chip with its remove control: a rounded outline, not a status pill.
// What the agent understood, in its lilac.
const CHIP = "type-body-sm inline-flex max-w-full items-center gap-2 rounded-[2px] border border-agent-ink/40 bg-agent-tint ps-2.5 pe-1";

interface Chip {
  filter: string;
  label: ReactNode;
}

type Translate = ReturnType<typeof useTranslations>;

/** 065S S1: the fuels as the buyer reads them, both hybrids as one "hybrid". */
export function fuelLabel(fuel: Fuel[], t: Translate, formats: Formats): string {
  return formats.alternatives(fuelNames(fuel).map((kind) => (kind === "hybrid" ? t("find.chips.hybrid") : t(`enums.fuel.${kind}`))));
}

/** One chip per filter that was set, in F-1's order. A list of values reads as "any of". 065S S3:
 * a family car's seats are one chip that names both, so removing it removes the family car. */
function chipsOf(filters: FindFilters, family: boolean, t: Translate, formats: Formats): Chip[] {
  const { max_price, min_year, body_type, fuel, gearbox, min_seats, max_owners, make, min_seller_level, no_red, green } = filters;
  const chips: Chip[] = [];
  if (max_price != null) {
    chips.push({ filter: "max_price", label: t.rich("find.chips.max_price", { price: formats.price(max_price), ...BIDI_TAGS }) });
  }
  if (min_year != null) chips.push({ filter: "min_year", label: t.rich("find.chips.min_year", { year: min_year, ...BIDI_TAGS }) });
  if (body_type?.length) {
    chips.push({ filter: "body_type", label: formats.alternatives(body_type.map((type) => t(`enums.body_type.${type}`))) });
  }
  if (fuel?.length) chips.push({ filter: "fuel", label: fuelLabel(fuel, t, formats) });
  if (gearbox) chips.push({ filter: "gearbox", label: t(`enums.gearbox.${gearbox}`) });
  if (family) {
    const label = min_seats === FAMILY_CAR_SEATS
      ? t("find.chips.family_seats", { count: min_seats })
      : t("find.family_words");
    chips.push({ filter: "family", label });
  }
  if (min_seats != null && (!family || min_seats !== FAMILY_CAR_SEATS)) {
    chips.push({ filter: "min_seats", label: t("find.chips.min_seats", { count: min_seats }) });
  }
  if (max_owners != null) chips.push({ filter: "max_owners", label: t("find.chips.max_owners", { count: max_owners }) });
  if (make) chips.push({ filter: "make", label: t.rich("find.chips.make", { make, ...BIDI_TAGS }) });
  if (min_seller_level != null) chips.push({ filter: "min_seller_level", label: t("find.chips.min_seller_level", { level: min_seller_level }) });
  if (no_red) chips.push({ filter: "no_red", label: t("find.chips.no_red") });
  const greenBadges = BADGE_ORDER.filter((badge) => green?.includes(badge));
  if (greenBadges.length > 0) {
    chips.push({ filter: "green", label: t("find.chips.green", { badges: formats.list(greenBadges.map((badge) => t(`badges.${badge}`))) }) });
  }
  return chips;
}

/** The chips for the filters that were set, then the criteria the server read beside them. */
function useChips(filters: FindFilters, criteria: FindGuidance["criteria"], family: boolean): Chip[] {
  const t = useTranslations();
  const formats = useFormats();
  const chips = chipsOf(filters, family, t, formats);
  for (const { key, label } of criteria ?? []) {
    if (family && key === "family") continue;
    chips.push({ filter: key, label: <bdi dir="auto" className="foreign wrap-anywhere">{label}</bdi> });
  }
  return chips;
}

// G-12: what a turn of the conversation understood, small and quiet inside its lilac answer.
const UNDERSTOOD_CHIP =
  "inline-flex max-w-full items-center rounded-[2px] bg-surface-1 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-agent-ink rtl:font-sans rtl:text-[12px]";

/** G-12: the same chips as the results show, without their remove controls, labelled as what
 * the agent understood. Nothing when no filter was set. */
interface UnderstoodChipsProps {
  filters: FindFilters | null;
  criteria?: FindGuidance["criteria"];
  family?: boolean;
}

export function UnderstoodChips({ filters, criteria, family = false }: UnderstoodChipsProps) {
  const t = useTranslations("conversation");
  const id = useId();
  const chips = useChips(filters ?? {}, criteria, family);
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <p id={id} className="sr-only">{t("understood")}</p>
      <ul className="flex flex-wrap gap-1.5" aria-labelledby={id} data-understood>
        {chips.map(({ filter, label }) => (
          <li key={filter} className={UNDERSTOOD_CHIP} data-filter={filter}>
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface FilterChipsProps {
  criteria?: FindGuidance["criteria"];
  filters: FindFilters;
  family?: boolean;
  onRemove: (filter: string) => void;
}

/** FC-2, HM-14, HM-15, OC-6: the filters the API applied, as chips in the page's language, each
 * with a remove control named after its chip. Nothing when no filter was set. */
export function FilterChips({ filters, criteria, family = false, onRemove }: FilterChipsProps) {
  const t = useTranslations();
  const id = useId();
  const chips = useChips(filters, criteria, family);
  if (chips.length === 0) return null;

  return (
    <>
      <p id={`${id}-label`} className="type-label">
        {t("find.searched_for")}
      </p>
      <span id={`${id}-remove`} hidden>
        {t("find.remove_filter")}
      </span>
      <ul className="flex flex-wrap gap-x-2 gap-y-4" aria-labelledby={`${id}-label`}>
        {chips.map(({ filter, label }) => (
          <li key={filter} className={CHIP} data-filter={filter}>
            <span id={`${id}-${filter}`}>{label}</span>
            <Button
              type="button"
              variant="quiet"
              size="inline"
              className="size-7 rounded-full text-ink-muted no-underline hover:text-ink"
              aria-labelledby={`${id}-remove ${id}-${filter}`}
              onClick={() => onRemove(filter)}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
