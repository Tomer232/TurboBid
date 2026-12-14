import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** 056J2: the account signed in here can no longer see this listing's private side, for
 * example after another tab signed in as someone else. Nothing private is left on the page. */
export function AccessLost({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("seller");
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="status">{t("access_lost")}</p>
      <Button type="button" variant="secondary" onClick={onRetry}>
        {t("access_lost_retry")}
      </Button>
    </div>
  );
}
