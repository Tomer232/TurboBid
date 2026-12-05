import { CircleAlert, CircleCheck, CircleHelp, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BadgeColour } from "@/lib/api/types";
import styles from "./badges.module.css";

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
    <span className={`${styles.pill} ${styles[colour]} type-label`} data-colour={colour}>
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" data-icon={colour} />
      {t(colour)}
    </span>
  );
}
