import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** L-14, spec 022 MU-10: with no registry reading, the seller's mileage is their word only;
 * the seller is told what that costs and which documents back it. A note, not an error: the
 * form goes on and the listing can go live. Text and triangle in flag on flag-tint (design
 * README, Colour). */
export function MileageEvidenceWarning() {
  const t = useTranslations("sell.odometer_warning");
  return (
    <Alert variant="destructive" role="note" className="rounded-md p-4 *:[svg]:translate-y-0">
      <TriangleAlert aria-hidden="true" className="size-5" />
      <AlertTitle className="font-bold">{t("title")}</AlertTitle>
      <AlertDescription>{t("body")}</AlertDescription>
    </Alert>
  );
}
