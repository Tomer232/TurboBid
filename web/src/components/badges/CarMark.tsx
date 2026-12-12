import { Car } from "lucide-react";
import type { BadgeColour } from "@/lib/api/types";

const TONES: Record<BadgeColour, string> = {
  green: "text-verified",
  yellow: "text-seller",
  red: "text-flag",
  grey: "text-ink-muted",
};

/** W-9, 051e: the Car symbol in the finding's colour. Decorative: the headline beside it
 * names the finding. */
export function CarMark({ colour, size }: { colour: BadgeColour; size: number }) {
  return (
    <Car
      className={`flex-none ${TONES[colour]}`}
      size={size}
      strokeWidth={size > 20 ? 1.75 : 2.25}
      aria-hidden="true"
      data-car-colour={colour}
    />
  );
}
