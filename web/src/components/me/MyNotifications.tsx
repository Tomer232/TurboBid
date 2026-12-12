"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { OPEN_NOTIFICATION_PARAM } from "@/components/notifications/notification-page";
import { NotificationOpenEvent } from "@/components/notifications/NotificationOpenEvent";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { NotificationSummary } from "@/components/notifications/NotificationSummary";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { getMyNotifications, markMyNotificationRead } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { MyNotificationOut, MyNotificationPage, Problem } from "@/lib/api/types";
import { EmptyItems } from "./ItemRow";
import { useMyItems } from "./useMyItems";

interface NotificationRowProps {
  item: MyNotificationOut;
  userId: string;
  opened: boolean;
}

/** Another read may commit after this one but reply first. In that case the older
 * response still confirms this row, but its count cannot safely update the bell. */
async function readNotification(userId: string, id: string): Promise<void> {
  let overlapped = false;
  function onRead(event: Event): void {
    if (event instanceof NotificationsReadEvent && event.userId === userId) overlapped = true;
  }
  window.addEventListener(NotificationsReadEvent.type, onRead);
  try {
    const { unread_count } = await markMyNotificationRead(id);
    window.dispatchEvent(new NotificationsReadEvent(userId, overlapped ? null : unread_count));
  } finally {
    window.removeEventListener(NotificationsReadEvent.type, onRead);
  }
}

/** NL-7: a row expands to what the notification means and a link to its page. The details
 * are the kind's template, never the stored email, which can hold the other party's email
 * address (spec 040 security, NL-6.a). Expanding an unread row marks that one row read; a
 * failed read leaves it unread. */
function NotificationRow({ item, userId, opened }: NotificationRowProps) {
  const t = useTranslations("notifications");
  const detailsId = useId();
  const [expanded, setExpanded] = useState(opened);
  const [read, setRead] = useState(item.read);
  const reading = useRef(false);
  const rowRef = useRef<HTMLLIElement>(null);

  function markRead(): void {
    if (read || reading.current) return;
    reading.current = true;
    readNotification(userId, item.id)
      .then(() => setRead(true))
      // On failure the row stays marked unread; expanding it again retries.
      .catch(() => undefined)
      .finally(() => {
        reading.current = false;
      });
  }

  // A new `open` link to this row, from the header popup, expands it again.
  const [openedBefore, setOpenedBefore] = useState(opened);
  if (opened !== openedBefore) {
    setOpenedBefore(opened);
    if (opened) setExpanded(true);
  }
  // Only the `open` link reads the row here, not a change of its read state.
  const onOpened = useEffectEvent(() => {
    rowRef.current?.scrollIntoView({ block: "nearest" });
    markRead();
  });
  useEffect(() => {
    if (opened) onOpened();
  }, [opened]);

  useEffect(() => {
    function onOpen(event: Event): void {
      if (event instanceof NotificationOpenEvent && event.notificationId === item.id) {
        setExpanded(true);
        onOpened();
      }
    }
    window.addEventListener(NotificationOpenEvent.type, onOpen);
    return () => window.removeEventListener(NotificationOpenEvent.type, onOpen);
  }, [item.id]);

  useEffect(() => {
    function onRead(event: Event): void {
      // Marking all read from the header popup leaves nothing unread.
      if (event instanceof NotificationsReadEvent && event.userId === userId && event.unreadCount === 0) {
        setRead(true);
      }
    }
    window.addEventListener(NotificationsReadEvent.type, onRead);
    return () => window.removeEventListener(NotificationsReadEvent.type, onRead);
  }, [userId]);

  function toggle(): void {
    if (!expanded) markRead();
    setExpanded(!expanded);
  }

  return (
    <li ref={rowRef} className="border-t border-ink">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={toggle}
        className="flex w-full cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-4 text-start text-ink"
      >
        <NotificationSummary item={item} read={read} />
        <ChevronDown
          size={18}
          strokeWidth={1.5}
          aria-hidden="true"
          className={expanded ? "rotate-180 self-center" : "self-center"}
        />
      </button>
      <div id={detailsId} hidden={!expanded} className="flex flex-col gap-3 pb-4">
        <p className="type-body-sm">{t(`kinds.${item.kind}.details`)}</p>
        <Link href={`/${item.path}`} className="type-body-sm self-start font-semibold">
          {t(`kinds.${item.kind}.action`)}
        </Link>
      </div>
    </li>
  );
}

function NotificationsList({ initialPage, userId }: { initialPage: MyNotificationPage; userId: string }) {
  const t = useTranslations("notifications");
  const openId = useSearchParams().get(OPEN_NOTIFICATION_PARAM);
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
        {loaded.items.map((item) => (
          <NotificationRow key={item.id} item={item} userId={userId} opened={item.id === openId} />
        ))}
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

/** NL-6 to NL-8: a paged view of the user's notifications in the site language; `?open=<id>`
 * opens that one expanded. */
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
