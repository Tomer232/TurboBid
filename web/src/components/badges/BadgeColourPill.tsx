import { CircleAlert, CircleCheck, CircleHelp, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { BadgeColour } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { COLOUR_TINT } from "./badge-colours";

const ICONS: Record<BadgeColour, LucideIcon> = {
  green: CircleCheck,
  yellow: CircleAlert,
  red: TriangleAlert,
  grey: CircleHelp,
};

/** W-9: a badge colour is always its icon and its word as well, never colour alone. */
export function BadgeColourPill({ colour }: { colour: BadgeColour }) {
  const t = useTranslations("badge_colours");
  const Icon = ICONS[colour];
  return (
    // The pill's icon is 16px, larger than Badge's default.
    <Badge className={cn(COLOUR_TINT[colour], "[&>svg]:size-4!")} data-colour={colour}>
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" data-icon={colour} />
      {t(colour)}
    </Badge>
  );
}
