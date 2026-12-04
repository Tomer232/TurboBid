import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";

export function Mileage({ km }: { km: number }) {
  const t = useTranslations("units");
  const formats = useFormats();
  return t.rich("km", { km: formats.number(km), ...BIDI_TAGS });
}
