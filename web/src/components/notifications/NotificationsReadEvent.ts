/** NL-7: update the header after mark-all-read without another count request. */
export class NotificationsReadEvent extends Event {
  static readonly type = "turbobid:notifications-read";

  constructor(readonly userId: string, readonly unreadCount: number) {
    super(NotificationsReadEvent.type);
  }
}
