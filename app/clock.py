"""Clock abstraction and local (Asia/Yakutsk) date-time helpers.

This is the only module allowed to call `datetime.now()`.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import TYPE_CHECKING, Literal, Protocol
from zoneinfo import ZoneInfo

if TYPE_CHECKING:
    from app.config import Settings

TZ = ZoneInfo("Asia/Yakutsk")

Period = Literal["today", "tomorrow", "week"]

_LOCAL_FORMATS = ("%d.%m.%Y %H:%M", "%d.%m.%Y в %H:%M")
_DATE_ONLY_FORMAT = "%d.%m.%Y"
_END_OF_DAY = time(23, 59)


class Clock(Protocol):
    def now(self) -> datetime: ...


def _localize(value: datetime) -> datetime:
    """Treat a naive datetime as Asia/Yakutsk; convert an aware one to Asia/Yakutsk."""
    if value.tzinfo is None:
        return value.replace(tzinfo=TZ)
    return value.astimezone(TZ)


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(TZ)


def real_now() -> datetime:
    """The real time, also on a stand whose clock is fixed: for ages such as a session's."""
    return datetime.now(TZ)


class FixedClock:
    def __init__(self, at: datetime) -> None:
        self._at = _localize(at)

    def now(self) -> datetime:
        return self._at


def make_clock(settings: Settings) -> Clock:
    if settings.stand_now is not None:
        return FixedClock(settings.stand_now)
    return SystemClock()


def resolve_period(period: Period, now: datetime) -> tuple[date, date]:
    today = now.date()
    if period == "today":
        return today, today
    if period == "tomorrow":
        tomorrow = today + timedelta(days=1)
        return tomorrow, tomorrow
    if period == "week":
        return today, today + timedelta(days=6)
    raise ValueError(f"unknown period: {period!r}")


def parse_local_datetime(value: str) -> datetime:
    """Parse a user-supplied local date-time; raise ValueError if it is not recognised."""
    text = value.strip()
    for fmt in _LOCAL_FORMATS:
        try:
            return _localize(datetime.strptime(text, fmt))
        except ValueError:
            pass
    try:
        day = datetime.strptime(text, _DATE_ONLY_FORMAT).date()
        return _localize(datetime.combine(day, _END_OF_DAY))
    except ValueError:
        pass
    try:
        return _localize(datetime.fromisoformat(text))
    except ValueError:
        raise ValueError(f"unrecognised date-time: {value!r}") from None
