/** The query parameter that names the notification the page opens expanded. */
export const OPEN_NOTIFICATION_PARAM = "open";

export const NOTIFICATIONS_PAGE = "/me/notifications";

/** The notifications page with one item expanded, as the header popup links to it. */
export function notificationPageHref(id: string): string {
  return `${NOTIFICATIONS_PAGE}?${new URLSearchParams({ [OPEN_NOTIFICATION_PARAM]: id })}`;
}
