import { BADGE_ORDER, type BadgeName } from "@/lib/api/types";

/** The badges always in the same order, whatever order the API sent. */
export function inBadgeOrder<T extends { badge: BadgeName }>(badges: T[]): T[] {
  return [...badges].sort((a, b) => BADGE_ORDER.indexOf(a.badge) - BADGE_ORDER.indexOf(b.badge));
}
