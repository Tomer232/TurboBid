/** NL-7: null asks the bell for a fresh count after overlapping reads. */
export class NotificationsReadEvent extends Event {
  static readonly type = "turbobid:notifications-read";

  constructor(readonly userId: string, readonly unreadCount: number | null) {
    super(NotificationsReadEvent.type);
  }
}
