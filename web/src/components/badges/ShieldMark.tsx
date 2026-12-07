import type { BadgeColour } from "@/lib/api/types";
import { cn } from "@/lib/utils";

// The mark drawn on the shield for each colour; grey holds nothing (CP-4).
const MARKS: Record<BadgeColour, string | null> = {
  green: "M14 25 L20 31 L31 19",
  yellow: "M14 25 H30",
  red: "M15 18 L29 32 M29 18 L15 32",
  grey: null,
};

const FILLS: Record<BadgeColour, string> = {
  green: "text-verified",
  yellow: "text-seller",
  red: "text-flag",
  grey: "text-line-strong",
};

/** CP-4: a 44x50 shield filled with the badge's colour, holding its mark. Decorative: the
 * tile's headline says the same in words (W-9). */
export function ShieldMark({ colour }: { colour: BadgeColour }) {
  const mark = MARKS[colour];
  return (
    <svg
      className={cn("flex-none", FILLS[colour])}
      width="44"
      height="50"
      viewBox="0 0 44 50"
      aria-hidden="true"
      data-shield={colour}
    >
      <path d="M22 2 L40 8 V23 C40 35 32 43 22 48 C12 43 4 35 4 23 V8 Z" fill="currentColor" />
      {mark && (
        <path
          d={mark}
          fill="none"
          stroke="var(--surface-0)"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
