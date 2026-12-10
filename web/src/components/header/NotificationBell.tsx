"use client";

import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { NotificationsReadEvent } from "@/components/notifications/NotificationsReadEvent";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { getMyNotifications } from "@/lib/api/listing-browser";

function BellLink({ count = 0 }: { count?: number }) {
  const t = useTranslations("notifications");
  const formats = useFormats();
  return (
    <Button asChild variant="outline" size="icon" className="relative size-10.5 text-ink no-underline hover:text-ink">
      <Link href="/me/notifications" aria-label={count > 0 ? t("unread_count", { count }) : t("title")}>
        <Bell size={20} strokeWidth={1.5} aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="type-label absolute -end-1 -top-1 min-w-4 rounded-sm bg-ink px-1 text-center text-surface-0"
          >
            <bdi dir="ltr">{count > 99 ? t("count_limit") : formats.number(count)}</bdi>
          </span>
        )}
      </Link>
    </Button>
  );
}

function BellWithCount({ userId }: { userId: string }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let current = true;
    let markedRead = false;

    function onRead(event: Event): void {
      if (!(event instanceof NotificationsReadEvent) || event.userId !== userId) return;
      markedRead = true;
      setCount(event.unreadCount);
    }

    window.addEventListener(NotificationsReadEvent.type, onRead);
    queueMicrotask(async () => {
      if (!current) return;
      const nextCount = await getMyNotifications(1, 1).then((page) => page.unread_count, () => 0);
      // A count read started before mark-all-read can arrive after it.
      if (current && !markedRead) setCount(nextCount);
    });
    return () => {
      current = false;
      window.removeEventListener(NotificationsReadEvent.type, onRead);
    };
  }, [pathname, query, userId]);

  return <BellLink count={count} />;
}

/** NL-3, NL-4: the link renders while the signed-in user's count loads. */
export function NotificationBell() {
  const userId = useSession().user?.id;
  if (!userId) return null;
  return (
    <Suspense fallback={<BellLink />}>
      <BellWithCount key={userId} userId={userId} />
    </Suspense>
  );
}
