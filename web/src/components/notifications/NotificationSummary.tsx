"use client";

import { useLocale, useTranslations } from "next-intl";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { useFormats } from "@/i18n/format";
import type { MyNotificationOut } from "@/lib/api/types";
import { titleInLocale } from "@/lib/localized-text";

/** NL-6.a: one notification as its kind's title and car line, its time and, while unread,
 * an "Unread" marker (NL-7: not colour alone). The header popup and the page share it. */
export function NotificationSummary({ item, read }: { item: MyNotificationOut; read: boolean }) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const formats = useFormats();
  return (
    <>
      <span className="wrap-anywhere">
        <span className="font-semibold">{t(`kinds.${item.kind}.title`)}</span>{" "}
        {t.rich(`kinds.${item.kind}.description`, {
          car: titleInLocale(item.listing_title, locale),
          ...BIDI_TAGS,
        })}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <time dateTime={item.created_at} className="type-body-sm text-ink-muted">
          <Ltr>{formats.dateTime(item.created_at)}</Ltr>
        </time>
        {!read && <Badge>{t("unread")}</Badge>}
      </span>
    </>
  );
}
