"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { useSession } from "@/components/session/SessionProvider";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { getMyNotifications, markMyNotificationsRead } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { MyNotificationOut, MyNotificationPage, Problem } from "@/lib/api/types";
import { EmptyItems, ItemRow } from "./ItemRow";
import { useMyItems } from "./useMyItems";

function NotificationRow({ item }: { item: MyNotificationOut }) {
  const t = useTranslations("notifications");
  const formats = useFormats();
  return (
    <ItemRow
      href={`/${item.path}`}
      title={<Foreign>{item.subject}</Foreign>}
      status={item.read ? null : <Badge>{t("unread")}</Badge>}
    >
      <time dateTime={item.created_at} className="type-body-sm text-ink-muted">
        <Ltr>{formats.dateTime(item.created_at)}</Ltr>
      </time>
      <details className="type-body-sm">
        <summary className="w-fit cursor-pointer underline underline-offset-4">{t("details")}</summary>
        <p dir="auto" className="foreign mt-2 whitespace-pre-wrap wrap-anywhere">{item.body}</p>
      </details>
    </ItemRow>
  );
}

function NotificationsList({ initialPage, userId }: { initialPage: MyNotificationPage; userId: string }) {
  const t = useTranslations("notifications");
  const [loaded, setLoaded] = useState(initialPage);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const sentMarkRead = useRef(false);

  useEffect(() => {
    if (sentMarkRead.current) return;
    sentMarkRead.current = true;
    markMyNotificationsRead().then(
      ({ unread_count }) => window.dispatchEvent(new NotificationsReadEvent(userId, unread_count)),
      () => undefined,
    );
  }, [userId]);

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
        {loaded.items.map((item) => <NotificationRow key={item.id} item={item} />)}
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

/** NL-6 to NL-8: a paged view of the stored text, with unread markers from each response. */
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
