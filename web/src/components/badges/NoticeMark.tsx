import { useTranslations } from "next-intl";

export function NoticeMark({ labelled = false }: { labelled?: boolean }) {
  const t = useTranslations("badges");
  return (
    <>
      <span aria-hidden="true" className="inline-grid size-4 shrink-0 place-items-center rounded-full bg-seller text-surface-0 text-xs font-bold">
        !
      </span>
      {labelled && <span className="sr-only">{t("notice_heading")}</span>}
    </>
  );
}
