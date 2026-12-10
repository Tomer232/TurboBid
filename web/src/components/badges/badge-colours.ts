import type { BadgeColour } from "@/lib/api/types";

/** W-9 (spec 010 section 2): each badge colour's text on its tint; grey is muted ink on
 * surface-2. */
export const COLOUR_TINT: Record<BadgeColour, string> = {
  green: "bg-verified-tint text-verified",
  yellow: "bg-seller-tint text-seller",
  red: "bg-flag-tint text-flag",
  grey: "bg-surface-3 text-ink-muted",
};
