/** NL-7: choosing a popup item opens its row even when the page already shows that `?open=`
 * link, where navigating to the same URL changes nothing. */
export class NotificationOpenEvent extends Event {
  static readonly type = "turbobid:notification-open";

  constructor(readonly notificationId: string) {
    super(NotificationOpenEvent.type);
  }
}
