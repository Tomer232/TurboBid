/** NL-7: update the header as soon as an item is read. */
export class NotificationsReadEvent extends Event {
  static readonly type = "turbobid:notifications-read";

  constructor(readonly userId: string, readonly unreadCount: number) {
    super(NotificationsReadEvent.type);
  }
}
