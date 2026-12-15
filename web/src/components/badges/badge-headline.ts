import { useTranslations } from "next-intl";
import type { BadgeColourOut, DisclosureGroup, ReasonOut } from "@/lib/api/types";

/** What a headline needs of a badge: the summary on cards, the detail on the car page. */
type BadgeSummary = Pick<BadgeColourOut, "colour" | "seller_level" | "headline_code">;

// Headlines that name the year of the finding they describe.
const YEAR_CODES = new Set(["collision_documented", "safety_repair"]);

/** 051e: the year of the strongest finding, from its date parameter. */
export function findingYear(reasons: ReasonOut[]): string | null {
  const strongest = reasons.find((reason) => reason.level === "colour");
  const date = strongest?.params.date;
  return typeof date === "string" && /^\d{4}/.test(date) ? date.slice(0, 4) : null;
}

/** Spec 064: a presentation demo listing's Seller level, simulated and never checked. */
export function isSimulated(badge: Pick<BadgeColourOut, "headline_code">): boolean {
  return badge.headline_code === "simulated_disclosure";
}

/** True when the badge comes from a listing-service that publishes 051 disclosure levels. */
export function hasDisclosureLevel(badge: BadgeSummary): boolean {
  return badge.seller_level !== undefined;
}

/** I-6, 051e: the words for each badge, in full beside the car page's marks and short on
 * cards. Without 051 fields the older colour headline stays, so a colour is never turned
 * into a level here. */
export function useBadgeHeadlines() {
  const t = useTranslations("badges");

  function seller(badge: BadgeSummary, form: "full" | "short" | "spoken"): string {
    if (badge.seller_level === undefined) {
      const legacy = `headlines.seller.${badge.colour}`;
      return form === "short" || !t.has(legacy) ? t("seller") : t(legacy);
    }
    // 065O: the detail row retains the disclosure. Cards show and speak only the level.
    if (form === "full" && isSimulated(badge)) {
      if (badge.seller_level === null) return t("disclosure.simulated_none");
      return t("disclosure.simulated_level", { level: badge.seller_level });
    }
    const prefix = form === "short" ? "short_" : "";
    if (badge.colour === "red") return t(`disclosure.${prefix}conflict`);
    if (badge.seller_level === null) {
      return form === "spoken" ? t("disclosure.no_basics_spoken") : t(`disclosure.${prefix}no_basics`);
    }
    return t(`disclosure.${prefix}level`, { level: badge.seller_level });
  }

  function sellerSpoken(badge: BadgeSummary): string {
    return seller(badge, isSimulated(badge) ? "full" : "spoken");
  }

  function car(badge: BadgeSummary, reasons: ReasonOut[], form: "full" | "short"): string {
    const code = badge.headline_code;
    const key = `${form === "short" ? "car_short" : "car_headlines"}.${code}`;
    const year = findingYear(reasons);
    if (code && t.has(key)) {
      if (form === "full" && YEAR_CODES.has(code) && !year) return t(`car_short.${code}`);
      return t(key, { year: year ?? "" });
    }
    if (code && t.has(`findings.${code}`)) return t(`findings.${code}`);
    if (form === "short") return t("car");
    return t(`headlines.car.${badge.colour}`);
  }

  function groups(names: DisclosureGroup[]): string[] {
    return names.map((name) => t(`groups.${name}`));
  }

  return { seller, sellerSpoken, car, groups };
}

/** What a screen reader hears for one card badge, never by colour alone (W-9). */
export function useSpokenBadge(): (badge: BadgeColourOut) => string {
  const t = useTranslations();
  const headlines = useBadgeHeadlines();
  return (badge) => {
    if (!hasDisclosureLevel(badge)) {
      return t("card.badge_colour", { badge: t(`badges.${badge.badge}`), colour: t(`badge_colours.${badge.colour}`) });
    }
    if (badge.badge === "seller") return headlines.seller(badge, "spoken");
    return `${t("badges.car")}: ${headlines.car(badge, [], "full")}`;
  };
}

/** 059 RC-4: what a badge's tip lists, each item in one to three words: the Seller groups
 * earned and any conflict, or the Car finding. Never a missing group, a count or advice. An
 * older summary without its groups names only its level; a pre-051 one only its colour. */
export function useBadgeTip(): (badge: BadgeColourOut | undefined) => string[] {
  const t = useTranslations();

  function sellerItems(badge: BadgeColourOut): string[] {
    // 065O: a demo listing's tip names its level only, never a group as completed.
    if (isSimulated(badge)) {
      return [badge.seller_level ? t("badges.tip.level", { level: badge.seller_level }) : t("badges.tip.unverified")];
    }
    const earned =
      badge.completed_groups?.map((group) => t(`badges.tip.groups.${group}`)) ??
      (badge.seller_level ? [t("badges.tip.level", { level: badge.seller_level })] : []);
    if (badge.colour === "red") return [...earned, t("badges.tip.conflict")];
    return earned.length > 0 ? earned : [t("badges.tip.unverified")];
  }

  function carItem(badge: BadgeColourOut): string {
    const key = `badges.tip.car.${badge.headline_code?.replace(/^car\./, "")}`;
    return badge.headline_code && t.has(key) ? t(key) : t(`badge_colours.${badge.colour}`);
  }

  return (badge) => {
    if (!badge) return [t("badges.tip.pending")];
    if (!hasDisclosureLevel(badge)) return [t(`badge_colours.${badge.colour}`)];
    const items = badge.badge === "seller" ? sellerItems(badge) : [carItem(badge)];
    return badge.has_notice ? [...items, t("badges.tip.notices")] : items;
  };
}
