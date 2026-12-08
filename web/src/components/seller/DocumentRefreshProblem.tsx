import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function DocumentRefreshProblem({ reload }: { reload: () => Promise<void> }) {
  const t = useTranslations("seller");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className="type-body-sm text-ink-muted">{t("document_refresh_problem")}</p>
      <Button type="button" variant="secondary" onClick={reload}>{t("refresh_checks")}</Button>
    </div>
  );
}
