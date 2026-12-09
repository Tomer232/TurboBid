import { useTranslations } from "next-intl";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { DocumentFactOut } from "@/lib/api/types";
import { Mileage } from "./Mileage";

// The field names a document reading can produce (agent-service, spec 006b), by how each
// value is shown.
const DATE_FIELDS = new Set(["ownership_date", "validity_date", "issue_date", "period_from", "period_to", "date"]);
const COUNT_FIELDS = new Set(["claims_count"]);
const LEFT_TO_RIGHT_FIELDS = new Set(["plate", "vin", "year", "station_licence_number"]);
export const CLAIM_FIELD = /^claim\.(\d+)\.(date|damage_type|status)$/;
const FINDING_FIELD = /^finding\./;

/** A fact's name from the catalogue, or null when the catalogue has none; a claim's part
 * carries the claim's number. */
export function useFactLabel(): (name: string) => string | null {
  const t = useTranslations("fact_names");
  return (name) => {
    const claim = CLAIM_FIELD.exec(name);
    if (claim) return t(`claim.${claim[2]}`, { number: claim[1] });
    return t.has(name) ? t(name) : null;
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
export function FactValue({ fact }: { fact: DocumentFactOut }) {
  const t = useTranslations("fact_values");
  const formats = useFormats();
  const { name, value } = fact;
  const part = CLAIM_FIELD.exec(name)?.[2];

  if (typeof value === "boolean") return t(value ? "yes" : "no");
  if (DATE_FIELDS.has(name) || part === "date") return <Ltr>{formats.date(String(value))}</Ltr>;
  if (name === "odometer" && typeof value === "number") return <Mileage km={value} />;
  if (COUNT_FIELDS.has(name) && typeof value === "number") return <Ltr>{formats.number(value)}</Ltr>;
  if (LEFT_TO_RIGHT_FIELDS.has(name)) return <Ltr>{value}</Ltr>;
  if (FINDING_FIELD.test(name) && t.has(`finding.${value}`)) return t(`finding.${value}`);
  if (part === "damage_type" && t.has(`damage_type.${value}`)) return t(`damage_type.${value}`);
  return <Foreign>{value}</Foreign>;
}
