"""Inclusive calendar date ranges for the disclosure rules (051a A3)."""

from __future__ import annotations

import calendar
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

ONE_DAY = timedelta(days=1)


@dataclass(frozen=True, order=True)
class DateRange:
    """Every day from `start` through `end`, both included."""

    start: date
    end: date

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def params(self) -> dict[str, str]:
        return {"from": self.start.isoformat(), "to": self.end.isoformat()}


def months_before(day: date, months: int) -> date:
    """The same day `months` calendar months earlier, clamped to the end of a shorter month,
    so 31 May minus 3 months is 28 February (29 in a leap year)."""
    month_index = day.year * 12 + day.month - 1 - months
    year, month = divmod(month_index, 12)
    last_day = calendar.monthrange(year, month + 1)[1]
    return date(year, month + 1, min(day.day, last_day))


def month_end(day: date) -> date:
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def date_range(start: date, end: date) -> DateRange | None:
    """None for an inverted range."""
    return DateRange(start, end) if start <= end else None


def intersect(first: DateRange, second: DateRange) -> DateRange | None:
    return date_range(max(first.start, second.start), min(first.end, second.end))


def union(ranges: Iterable[DateRange]) -> list[DateRange]:
    """Overlapping and adjacent ranges merged, in date order."""
    merged: list[DateRange] = []
    for current in sorted(ranges):
        if merged and current.start <= merged[-1].end + ONE_DAY:
            last = merged[-1]
            merged[-1] = DateRange(last.start, max(last.end, current.end))
        else:
            merged.append(current)
    return merged


def uncovered(requested: DateRange, covered: list[DateRange]) -> list[DateRange]:
    """The days of `requested` that no range in `covered` (merged, inside it) contains."""
    gaps = []
    cursor = requested.start
    for part in covered:
        if (gap := date_range(cursor, part.start - ONE_DAY)) is not None:
            gaps.append(gap)
        cursor = max(cursor, part.end + ONE_DAY)
    if (gap := date_range(cursor, requested.end)) is not None:
        gaps.append(gap)
    return gaps
