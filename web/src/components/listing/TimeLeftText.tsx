import { useTranslations } from "next-intl";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { TimeLeft } from "@/lib/time-left";

/** `2d 4h` while a day or more remains, then `02:14:09`, then "closing" at zero. */
export function TimeLeftText({ left }: { left: TimeLeft }) {
  const t = useTranslations("time_left");
  const formats = useFormats();
  if (left.kind === "over") return t("closing");
  if (left.kind === "days") return t("days_hours", { days: left.days, hours: left.hours });
  const clock = [left.hours, left.minutes, left.seconds].map(formats.twoDigits).join(":");
  return <Ltr>{clock}</Ltr>;
}
