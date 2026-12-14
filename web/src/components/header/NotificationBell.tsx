"use client";

import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { NOTIFICATIONS_PAGE } from "@/components/notifications/notification-page";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { RecentNotifications } from "@/components/notifications/RecentNotifications";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { getMyNotifications, markAllMyNotificationsRead } from "@/lib/api/listing-browser";
import type { MyNotificationPage } from "@/lib/api/types";

const RECENT_COUNT = 5;
const BELL_CLASSES = "relative size-10.5 text-ink no-underline hover:text-ink max-[374px]:size-10";
const COUNT_MARK = "type-label absolute -end-1 -top-1 min-w-4 rounded-sm px-1 text-center";

/** 061D U3.4 (A8): the unread count, or "unavailable" when it could not be read. An unread
 * count that failed must not read as zero. */
type UnreadCount = number | "unavailable";

function BellIcon({ count }: { count: UnreadCount }) {
  const t = useTranslations("notifications");
  const formats = useFormats();
  return (
    <>
      <Bell size={20} strokeWidth={1.5} aria-hidden="true" />
      {count === "unavailable" && (
        <span aria-hidden="true" data-unread="unavailable" className={`${COUNT_MARK} border border-ink bg-surface-0 text-ink`}>
          –
        </span>
      )}
      {typeof count === "number" && count > 0 && (
        <span aria-hidden="true" data-unread={count} className={`${COUNT_MARK} bg-ink text-surface-0`}>
          <bdi dir="ltr">{count > 99 ? t("count_limit") : formats.number(count)}</bdi>
        </span>
      )}
    </>
  );
}

function useBellLabel(count: UnreadCount): string {
  const t = useTranslations("notifications");
  if (count === "unavailable") return t("count_unavailable");
  return count > 0 ? t("unread_count", { count }) : t("title");
}

/** Before the URL is known on the client: a plain link to the page, which works without
 * scripts. */
function BellLink() {
  return (
    <Button asChild variant="outline" size="icon" className={BELL_CLASSES}>
      <Link href={NOTIFICATIONS_PAGE} aria-label={useBellLabel(0)}>
        <BellIcon count={0} />
      </Link>
    </Button>
  );
}

function BellWithPopup({ userId }: { userId: string }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [count, setCount] = useState<UnreadCount>(0);
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState(false);
  // Bumped on every read, so a count request started before it cannot overwrite it.
  const readVersion = useRef(0);
  const label = useBellLabel(count);

  useEffect(() => {
    function onRead(event: Event): void {
      if (!(event instanceof NotificationsReadEvent) || event.userId !== userId) return;
      readVersion.current += 1;
      if (event.unreadCount === null) setRefresh((value) => value + 1);
      else setCount(event.unreadCount);
    }
    window.addEventListener(NotificationsReadEvent.type, onRead);
    return () => window.removeEventListener(NotificationsReadEvent.type, onRead);
  }, [userId]);

  useEffect(() => {
    let current = true;
    const version = readVersion.current;
    getMyNotifications(1, 1)
      .then((page): UnreadCount => page.unread_count, (): UnreadCount => "unavailable")
      .then((nextCount) => {
        if (current && version === readVersion.current) setCount(nextCount);
      });
    return () => {
      current = false;
    };
  }, [pathname, query, userId, refresh]);

  const loadRecent = useCallback(async (): Promise<MyNotificationPage> => {
    const version = readVersion.current;
    const page = await getMyNotifications(1, RECENT_COUNT);
    if (version === readVersion.current) setCount(page.unread_count);
    return page;
  }, []);

  async function markAllRead(): Promise<void> {
    const { unread_count } = await markAllMyNotificationsRead();
    window.dispatchEvent(new NotificationsReadEvent(userId, unread_count));
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" className={BELL_CLASSES} aria-label={label}>
          <BellIcon count={count} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="flex w-[min(24rem,calc(100vw-32px))] flex-col gap-3"
      >
        <RecentNotifications
          unreadCount={count === "unavailable" ? 0 : count}
          loadRecent={loadRecent}
          markAllRead={markAllRead}
          onSelect={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

/** NL-3, NL-4: the bell shows the signed-in user's unread count and opens their five most
 * recent notifications. */
export function NotificationBell() {
  const userId = useSession().user?.id;
  if (!userId) return null;
  return (
    <Suspense fallback={<BellLink />}>
      <BellWithPopup key={userId} userId={userId} />
    </Suspense>
  );
}
