"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Button } from "@/components/ui/button";
import { PopoverClose } from "@/components/ui/popover";
import { Link } from "@/i18n/navigation";
import { problemOf } from "@/lib/api/request";
import type { MyNotificationPage, Problem } from "@/lib/api/types";
import { NOTIFICATIONS_PAGE, notificationPageHref } from "./notification-page";
import { NotificationOpenEvent } from "./NotificationOpenEvent";
import { NotificationSummary } from "./NotificationSummary";

type Loaded = { attempt: number; result: MyNotificationPage | { problem: Problem } };

interface RecentNotificationsProps {
  unreadCount: number;
  loadRecent: () => Promise<MyNotificationPage>;
  markAllRead: () => Promise<void>;
  onSelect: () => void;
}

/** The header popup's content: loaded each time it opens, and opening it marks nothing. */
export function RecentNotifications({ unreadCount, loadRecent, markAllRead, onSelect }: RecentNotificationsProps) {
  const t = useTranslations("notifications");
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [allRead, setAllRead] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markProblem, setMarkProblem] = useState<Problem | null>(null);

  useEffect(() => {
    let current = true;
    loadRecent()
      .catch((error: unknown) => ({ problem: problemOf(error) }))
      .then((result) => {
        if (current) setLoaded({ attempt, result });
      });
    return () => {
      current = false;
    };
  }, [loadRecent, attempt]);

  async function onMarkAllRead(): Promise<void> {
    setMarking(true);
    setMarkProblem(null);
    try {
      await markAllRead();
      setAllRead(true);
    } catch (error) {
      setMarkProblem(problemOf(error));
    } finally {
      setMarking(false);
    }
  }

  const result = loaded?.attempt === attempt ? loaded.result : null;
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="type-body font-semibold">{t("title")}</h2>
        <PopoverClose asChild>
          <Button type="button" variant="quiet" size="inline" aria-label={t("close")}>
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </PopoverClose>
      </div>
      {unreadCount > 0 && !allRead && (
        <Button
          type="button"
          variant="quiet"
          size="inline"
          className="type-body-sm self-start"
          disabled={marking}
          onClick={onMarkAllRead}
        >
          {t("mark_all_read")}
        </Button>
      )}
      {markProblem && <ProblemMessage problem={markProblem} />}
      {!result && <p className="type-body-sm text-ink-muted">{t("loading")}</p>}
      {result && "problem" in result && (
        <>
          <ProblemMessage problem={result.problem} />
          <Button type="button" variant="outline" className="self-start" onClick={() => setAttempt(attempt + 1)}>
            {t("retry")}
          </Button>
        </>
      )}
      {result && "items" in result && result.items.length === 0 && (
        <p className="type-body-sm">{t("empty")}</p>
      )}
      {result && "items" in result && result.items.length > 0 && (
        <ul className="flex flex-col">
          {result.items.map((item) => (
            <li key={item.id} className="border-t border-ink">
              <Link
                href={notificationPageHref(item.id)}
                onClick={() => {
                  onSelect();
                  window.dispatchEvent(new NotificationOpenEvent(item.id));
                }}
                className="flex flex-col gap-1 py-3 text-ink no-underline hover:text-ink hover:underline"
              >
                <NotificationSummary item={item} read={allRead || item.read} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href={NOTIFICATIONS_PAGE} onClick={onSelect} className="type-body-sm self-start font-semibold">
        {t("view_all")}
      </Link>
    </>
  );
}
