import { useTranslations } from "next-intl";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { DocumentFactOut } from "@/lib/api/types";
import { documentFactCatalogueKey } from "./document-fact-names";
import { Mileage } from "./Mileage";

const DATE_FIELDS = new Set([
  "ownership_date", "validity_date", "last_test_date", "test_valid_until", "policy_period.from", "policy_period.to",
  "claims_period.from", "claims_period.to", "claim.date", "service_visit.date", "inspection.date",
]);
const ODOMETER_FIELDS = new Set(["odometer", "service_visit.odometer", "inspection.odometer"]);
const LEFT_TO_RIGHT_FIELDS = new Set([
  "plate", "vin", "vin_ending", "year", "station_licence_number",
  "inspection.station_licence_number", "service_visit.garage_licence_number",
]);
const ENUM_FIELDS: Readonly<Record<string, string>> = {
  "claim.damage_type": "damage_type",
  "claims_period.basis": "claims_basis",
  "service_visit.kind": "service_kind",
  use: "use",
};

/** TB-9, I-7.a: translate values only for fields with a closed set of options. */
function factEnumKey(name: string, value: string): string | null {
  const field = documentFactCatalogueKey(name);
  if (field.startsWith("inspection.finding.")) return `finding.${value}`;
  const category = ENUM_FIELDS[field];
  return category ? `${category}.${value}` : null;
}

/** A fact's name from the catalogue, or null when the catalogue has none. */
export function useFactLabel(): (name: string) => string | null {
  const t = useTranslations("fact_names");
  return (name) => {
    const key = documentFactCatalogueKey(name);
    return t.has(key) ? t(key) : null;
  };
}

/** I-7.a: a fact's name from the catalogue, or "Other detail". */
export function useFactName(): (name: string) => string {
  const t = useTranslations("fact_names");
  const factLabel = useFactLabel();
  return (name) => factLabel(name) ?? t("unknown");
}

/** A fact's value the way its kind reads: dates, counts and plates left to right, enum
 * values from the catalogue, free text with its own direction (I-4.a, I-7.a). */
export function FactValue({ fact }: { fact: Pick<DocumentFactOut, "name" | "value"> }) {
  const t = useTranslations("fact_values");
  const formats = useFormats();
  const { value } = fact;
  const name = documentFactCatalogueKey(fact.name);

  if (typeof value === "boolean") return t(value ? "yes" : "no");
  if (DATE_FIELDS.has(name)) return <Ltr>{formats.date(String(value))}</Ltr>;
  if (ODOMETER_FIELDS.has(name) && typeof value === "number") return <Mileage km={value} />;
  if (LEFT_TO_RIGHT_FIELDS.has(name)) return <Ltr>{value}</Ltr>;
  if (name === "claim.loss_of_value_percent" && typeof value === "number") return <Ltr>{formats.percent(value / 100)}</Ltr>;
  if (typeof value === "number") return <Ltr>{formats.number(value)}</Ltr>;
  const enumKey = factEnumKey(name, value);
  if (enumKey && t.has(enumKey)) return t(enumKey);
  return <Foreign>{value}</Foreign>;
}
