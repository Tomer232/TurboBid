import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ReasonOut } from "@/lib/api/types";

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;

/** Who reads the badge: the seller on their own listing page, or anyone on the public one. */
export type BadgeView = "seller" | "buyer";

interface DateRange {
  from: string;
  to: string;
}

interface LicenceDifference {
  field: string;
  licence: unknown;
  registry: unknown;
}

/** 045 LI-1: the licence's match fields that failed, by kind. */
interface LicenceFields {
  unconfirmed: string[];
  different: LicenceDifference[];
}

function isDateRange(value: unknown): value is DateRange {
  if (typeof value !== "object" || value === null) return false;
  return "from" in value && typeof value.from === "string" && DATE_PARAM.test(value.from) &&
    "to" in value && typeof value.to === "string" && DATE_PARAM.test(value.to);
}

function isLicenceDifference(value: unknown): value is LicenceDifference {
  return typeof value === "object" && value !== null && "field" in value && typeof value.field === "string";
}

/** A licence reason stored before 045 carries no fields and keeps its general sentence. */
function licenceFields(params: Record<string, unknown>): LicenceFields | null {
  const { unconfirmed, different } = params;
  if (!Array.isArray(unconfirmed) || !Array.isArray(different)) return null;
  return {
    unconfirmed: unconfirmed.filter((field): field is string => typeof field === "string"),
    different: different.filter(isLicenceDifference),
  };
}

/** I-6: a reason as the catalogue's sentence for its rule. The seller reads which licence
 * values differ from the registry; a buyer reads only which fields failed (045 LI-2, LI-3). */
export function useReasonText(view: BadgeView): (reason: ReasonOut) => ReactNode {
  const t = useTranslations();
  const formats = useFormats();

  /** Items joined with the catalogue's "and", as listing-service joins them for emails and
   * MCP results (TX-1). */
  function andList(items: string[]): string {
    if (items.length < 2) return items.join("");
    return t("badges.list_and", { items: items.slice(0, -1).join(", "), last: items[items.length - 1] });
  }

  function shown(value: unknown): string {
    return typeof value === "string" && DATE_PARAM.test(value) ? formats.date(value) : String(value);
  }

  function licenceText({ unconfirmed, different }: LicenceFields): string {
    const name = (field: string) => t(`badges.licence_check.fields.${field}`);
    if (view === "buyer") {
      const failed = [...unconfirmed, ...different.map(({ field }) => field)];
      return t("badges.licence_check.buyer", { fields: andList(failed.map(name)) });
    }
    const sentences = different.map(({ field, licence, registry }) =>
      t("badges.licence_check.different", { field: name(field), licence: shown(licence), registry: shown(registry) }),
    );
    if (unconfirmed.length > 0) {
      sentences.unshift(t("badges.licence_check.unconfirmed", { fields: andList(unconfirmed.map(name)) }));
    }
    return [...sentences, t("badges.licence_check.recheck")].join(" ");
  }

  /** 045 GP-1: the stretches of the ownership period no claims evidence covers. */
  function gapsText(gaps: DateRange[]): string {
    const ranges = gaps.map(({ from, to }) => t("badges.date_range", { from: formats.date(from), to: formats.date(to) }));
    return andList(ranges);
  }

  return ({ rule_id, params, severity }) => {
    const finding = `badges.findings.${rule_id}`;
    if (severity && t.has(finding)) return t(finding);
    const licence = rule_id === "seller.licence_incomplete" ? licenceFields(params) : null;
    if (licence) return licenceText(licence);

    const gaps = Array.isArray(params.gaps) ? params.gaps.filter(isDateRange) : [];
    const withGaps = `badges.with_gaps.${rule_id}`;
    if (gaps.length > 0 && t.has(withGaps)) return t(withGaps, { gaps: gapsText(gaps) });

    const emptyPeriod = `badges.empty_period.${rule_id}`;
    if (params.from === undefined && t.has(emptyPeriod)) return t(emptyPeriod);

    const values: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(params)) {
      if (typeof value === "number") {
        values[name] = name === "mileage" ? formats.number(value) : value;
      } else if (typeof value === "string") {
        values[name] = DATE_PARAM.test(value) ? formats.date(value) : value;
      }
    }
    return t.rich(`badge_rules.${rule_id}`, { ...values, ...BIDI_TAGS });
  };
}
