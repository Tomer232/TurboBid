"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { useSession } from "@/components/session/SessionProvider";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { Link, useRouter } from "@/i18n/navigation";
import { getMyNotifications, markMyNotificationRead } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { MyNotificationOut, MyNotificationPage, Problem } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { EmptyItems } from "./ItemRow";
import { useMyItems } from "./useMyItems";

const READ_TIMEOUT_MS = 1_000;

function NotificationRow({ item, userId }: { item: MyNotificationOut; userId: string }) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const formats = useFormats();
  const router = useRouter();
  const href = `/${item.path}`;
  const [read, setRead] = useState(item.read);
  const reading = useRef(false);

  async function readAndNavigate(): Promise<void> {
    if (reading.current) return;
    reading.current = true;
    try {
      const { unread_count } = await markMyNotificationRead(item.id, AbortSignal.timeout(READ_TIMEOUT_MS));
      setRead(true);
      window.dispatchEvent(new NotificationsReadEvent(userId, unread_count));
    } finally {
      reading.current = false;
      router.push(href);
    }
  }

  return (
    <li className="border-t border-ink">
      <Link
        href={href}
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-4 text-ink no-underline hover:text-ink"
        onNavigate={(event) => {
          if (read) return;
          event.preventDefault();
          void readAndNavigate().catch(() => undefined);
        }}
      >
        <span className="wrap-anywhere">
          <span className="font-semibold underline">{t(`kinds.${item.kind}.title`)}</span>{" "}
          {t.rich(`kinds.${item.kind}.description`, {
            car: inLocale(item.listing_title, locale),
            ...BIDI_TAGS,
          })}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <time dateTime={item.created_at} className="type-body-sm text-ink-muted">
            <Ltr>{formats.dateTime(item.created_at)}</Ltr>
          </time>
          {!read && <Badge>{t("unread")}</Badge>}
        </span>
      </Link>
    </li>
  );
}

function NotificationsList({ initialPage, userId }: { initialPage: MyNotificationPage; userId: string }) {
  const t = useTranslations("notifications");
  const [loaded, setLoaded] = useState(initialPage);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  async function loadMore(): Promise<void> {
    setLoadingMore(true);
    setProblem(null);
    try {
      const next = await getMyNotifications(loaded.page + 1);
      // New arrivals can move an item from the last page into this one.
      const seen = new Set(loaded.items.map((item) => item.id));
      setLoaded({ ...next, items: [...loaded.items, ...next.items.filter((item) => !seen.has(item.id))] });
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <>
      <ul className="flex flex-col gap-2">
        {loaded.items.map((item) => <NotificationRow key={item.id} item={item} userId={userId} />)}
      </ul>
      {problem && <ProblemMessage problem={problem} />}
      {loaded.page * loaded.page_size < loaded.total && (
        <Button type="button" variant="outline" className="self-start" disabled={loadingMore} onClick={loadMore}>
          {t(problem ? "retry" : "show_more")}
        </Button>
      )}
    </>
  );
}

/** NL-6 to NL-8: a paged view of the user's notifications in the site language. */
export function MyNotifications() {
  const t = useTranslations("notifications");
  const [attempt, setAttempt] = useState(0);
  const loaded = useMyItems(getMyNotifications, attempt);
  const userId = useSession().user?.id;

  if (!loaded || !userId) return null;
  if ("problem" in loaded) {
    return (
      <>
        <ProblemMessage problem={loaded.problem} />
        <Button type="button" variant="outline" className="self-start" onClick={() => setAttempt(attempt + 1)}>
          {t("retry")}
        </Button>
      </>
    );
  }
  if (loaded.items.length === 0) return <EmptyItems>{t("empty")}</EmptyItems>;
  return <NotificationsList key={userId} initialPage={loaded} userId={userId} />;
}
