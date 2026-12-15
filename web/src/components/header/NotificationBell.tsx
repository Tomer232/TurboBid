"use client";

import { Bell, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAnnouncements } from "@/components/announcements/AnnouncementsProvider";
import { JustListedPanel } from "@/components/announcements/JustListedPanel";
import { NOTIFICATIONS_PAGE } from "@/components/notifications/notification-page";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { RecentNotifications } from "@/components/notifications/RecentNotifications";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

/** 065L: the bell's name: the account's unread notifications, then the cars just listed. A
 * guest has no account count (null), so the name starts "Notifications". */
function useBellLabel(count: UnreadCount | null, justListed: number): string {
  const t = useTranslations("notifications");
  let account = t("title");
  if (count === "unavailable") account = t("count_unavailable");
  else if (count !== null && count > 0) account = t("unread_count", { count });
  return justListed > 0 ? `${account}, ${t("just_listed_count", { count: justListed })}` : account;
}

/** The number on the bell: unread notifications and cars just listed, or "unavailable" when
 * the unread count could not be read. */
function badgeCount(count: UnreadCount | null, justListed: number): UnreadCount {
  return count === "unavailable" ? count : (count ?? 0) + justListed;
}

/** The cars under "Just listed", or zero outside AnnouncementsProvider. */
function useJustListedCount(): number {
  return useAnnouncements()?.state.entries.length ?? 0;
}

/** The bell's popup is open while the Just listed list is, so a banner's "Show all" opens it. */
function useBellOpen(): [boolean, (open: boolean) => void] {
  const announcements = useAnnouncements();
  const [open, setOpen] = useState(false);
  return announcements ? [announcements.listOpen, announcements.setListOpen] : [open, setOpen];
}

interface BellPopupProps {
  label: string;
  count: UnreadCount;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}

function BellPopup({ label, count, open, onOpenChange, children }: BellPopupProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" className={BELL_CLASSES} aria-label={label}>
          <BellIcon count={count} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="flex max-h-[min(640px,calc(100dvh-96px))] w-[min(24rem,calc(100vw-32px))] flex-col gap-3 overflow-y-auto"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** Before the URL is known on the client: a plain link to the page, which works without
 * scripts. */
function BellLink() {
  return (
    <Button asChild variant="outline" size="icon" className={BELL_CLASSES}>
      <Link href={NOTIFICATIONS_PAGE} aria-label={useBellLabel(0, 0)}>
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
  const [open, setOpen] = useBellOpen();
  const justListed = useJustListedCount();
  const announcements = useAnnouncements();
  // Bumped on every read, so a count request started before it cannot overwrite it.
  const readVersion = useRef(0);
  const label = useBellLabel(count, justListed);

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
    <BellPopup label={label} count={badgeCount(count, justListed)} open={open} onOpenChange={setOpen}>
      <RecentNotifications
        unreadCount={count === "unavailable" ? 0 : count}
        loadRecent={loadRecent}
        markAllRead={markAllRead}
        onSelect={() => setOpen(false)}
      />
      {announcements && (
        <div className="border-t border-line pt-3">
          <JustListedPanel />
        </div>
      )}
    </BellPopup>
  );
}

/** 065L: a guest's bell holds only the cars just listed. */
function GuestBell() {
  const t = useTranslations("notifications");
  const [open, setOpen] = useBellOpen();
  const justListed = useJustListedCount();
  return (
    <BellPopup label={useBellLabel(null, justListed)} count={justListed} open={open} onOpenChange={setOpen}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="type-body font-semibold">{t("title")}</h2>
        <PopoverClose asChild>
          <Button type="button" variant="quiet" size="inline" aria-label={t("close")}>
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </PopoverClose>
      </div>
      <JustListedPanel />
    </BellPopup>
  );
}

/** NL-3, NL-4, NEW-3, 065L: the header's one bell. Signed in, it shows the unread count and
 * opens the five most recent notifications; for everyone it also lists the cars just listed. */
export function NotificationBell() {
  const userId = useSession().user?.id;
  const announcements = useAnnouncements();
  if (!userId) return announcements === null ? null : <GuestBell />;
  return (
    <Suspense fallback={<BellLink />}>
      <BellWithPopup key={userId} userId={userId} />
    </Suspense>
  );
}
