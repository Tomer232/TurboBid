import { useTranslations } from "next-intl";
import { fuelLabel } from "@/components/find/FilterChips";
import { useFormats } from "@/i18n/format";
import type { FindFilters } from "@/lib/api/types";

// The seats the server reads a family car as; any other count was the buyer's own.
const FAMILY_CAR_SEATS = 5;

/** After chip removal the original words are stale. Rebuild only the surviving conditions,
 * using the same public labels as the chips and the server's additional criteria, an order
 * among them. 065S: a family car's seats come back as "family car", so it stays a family car. */
export function useFilterText() {
  const t = useTranslations();
  const formats = useFormats();
  return (filters: FindFilters, labels: string[], family = false): string => {
    const parts = [...labels];
    const { max_price, min_year, body_type, fuel, gearbox, min_seats, max_owners, make, min_seller_level, no_red, green } = filters;
    const ltr = (value: string) => value;
    if (max_price != null) parts.push(t.markup("find.chips.max_price", { price: formats.price(max_price), ltr }));
    if (min_year != null) parts.push(t.markup("find.chips.min_year", { year: min_year, ltr }));
    if (body_type?.length) parts.push(formats.alternatives(body_type.map((type) => t(`enums.body_type.${type}`))));
    if (fuel?.length) parts.push(fuelLabel(fuel, t, formats));
    if (gearbox) parts.push(t(`enums.gearbox.${gearbox}`));
    if (family) parts.push(t("find.family_words"));
    if (min_seats != null && (!family || min_seats !== FAMILY_CAR_SEATS)) parts.push(t("find.chips.min_seats", { count: min_seats }));
    if (max_owners != null) parts.push(t("find.chips.max_owners", { count: max_owners }));
    if (make) parts.push(make);
    if (min_seller_level != null) parts.push(t("find.chips.min_seller_level", { level: min_seller_level }));
    if (no_red) parts.push(t("find.chips.no_red"));
    if (green?.length) parts.push(t("find.chips.green", { badges: formats.list(green.map((badge) => t(`badges.${badge}`))) }));
    return parts.join(", ");
  };
}
