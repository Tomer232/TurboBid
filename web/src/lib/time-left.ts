const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;

export type TimeLeft =
  | { kind: "over" }
  | { kind: "days"; days: number; hours: number }
  | { kind: "clock"; hours: number; minutes: number; seconds: number };

/** Time left until `endsAt` at `nowMs`, which is server time, never the device clock
 * (B-7.b). Days and hours while a day or more remains, then a clock (design README). */
export function timeLeft(endsAt: string, nowMs: number): TimeLeft {
  const totalSeconds = Math.floor((Date.parse(endsAt) - nowMs) / 1000);
  if (totalSeconds <= 0) return { kind: "over" };
  const days = Math.floor(totalSeconds / SECONDS_PER_DAY);
  const hours = Math.floor((totalSeconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  if (days >= 1) return { kind: "days", days, hours };
  return {
    kind: "clock",
    hours,
    minutes: Math.floor((totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    seconds: totalSeconds % SECONDS_PER_MINUTE,
  };
}

/** The design gives `brand` to the countdown in its last hour. */
export function isLastHour(left: TimeLeft): boolean {
  return left.kind === "clock" && left.hours === 0;
}

/** A `Retry-After` wait in whole minutes, at least one, as the rate-limit sentences say it. */
export function minutesToWait(retryAfterSeconds: number): number {
  return Math.max(1, Math.ceil(retryAfterSeconds / SECONDS_PER_MINUTE));
}
