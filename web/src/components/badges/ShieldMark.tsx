import type { BadgeColour, DisclosureGroup, SellerLevel } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/** The groups in the order the shield is drawn. */
export const DISCLOSURE_GROUPS: DisclosureGroup[] = ["basics", "service", "claims"];

// One stroke per group, on physical sides that stay put in Hebrew and English (051e): right
// is basics, left is routine service, top is claims. The gaps at both shoulders and at the
// tip keep the three strokes apart; there is no outline around them.
const STROKES: Record<DisclosureGroup, string> = {
  basics: "M40 12 V23 C40 34.5 32.5 42.5 24 46.8",
  service: "M4 12 V23 C4 34.5 11.5 42.5 20 46.8",
  claims: "M7.5 7.4 L22 2.6 L36.5 7.4",
};

const SIZES = {
  row: { width: 40, height: 45, numeral: 17 },
  masthead: { width: 39, height: 44, numeral: 21 },
  card: { width: 20, height: 23, numeral: 19 },
};

interface ShieldMarkProps {
  /** Null is the grey dash; undefined, a listing-service that does not send levels yet. */
  level: SellerLevel | null | undefined;
  /** The earned groups; undefined when the payload only carries the level (cards). */
  groups: DisclosureGroup[] | undefined;
  /** Red is an unresolved seller conflict: the earned strokes turn red. */
  colour: BadgeColour;
  size: keyof typeof SIZES;
}

// Legacy badges and the masthead summary use one published colour for the entire shield.
const STATUS_TONES: Record<BadgeColour, string> = {
  green: "text-verified",
  yellow: "text-seller",
  red: "text-flag",
  grey: "text-line-strong",
};

function strokeTone(earned: boolean, colour: BadgeColour, groupsKnown: boolean): string {
  if (!groupsKnown) return "text-ink-muted";
  if (!earned) return "text-line-strong";
  return colour === "red" ? "text-flag" : "text-verified";
}

/** W-9, 051e: the Seller shield as three separate strokes and the level or a dash at its
 * centre. Decorative: the label beside it says the same in words. */
export function ShieldMark({ level, groups, colour, size }: ShieldMarkProps) {
  const { width, height, numeral } = SIZES[size];
  const earned = new Set(groups ?? []);
  const tone = (group: DisclosureGroup) =>
    level === undefined ? STATUS_TONES[colour] : strokeTone(earned.has(group), colour, groups !== undefined);
  const masthead = size === "masthead";
  return (
    <svg
      className={cn("flex-none", masthead && (colour === "grey" ? "text-ink-muted" : STATUS_TONES[colour]))}
      width={width}
      height={height}
      viewBox="0 0 44 50"
      aria-hidden="true"
      data-shield-level={level === undefined ? "unknown" : (level ?? "dash")}
    >
      {masthead && <path d="M4 9 L22 3 L40 9 V23 Q40 39 22 48 Q4 39 4 23 Z" />}
      {DISCLOSURE_GROUPS.map((group) => (
        <path
          key={group}
          d={STROKES[group]}
          className={masthead ? undefined : tone(group)}
          stroke="currentColor"
          strokeWidth={size === "row" ? 3.5 : 4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          data-segment={group}
          data-earned={level === undefined || groups === undefined ? undefined : earned.has(group)}
        />
      ))}
      {level !== undefined && (
        <text
          x="22"
          y="28"
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={numeral}
          fontWeight="700"
          className={cn("font-mono", colour === "red" ? "fill-flag" : "fill-ink")}
        >
          {level ?? "—"}
        </text>
      )}
    </svg>
  );
}
