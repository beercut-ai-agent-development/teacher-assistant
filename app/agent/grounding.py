"""Deadline grounding: which dates and times a text states, and whether a deadline is stated.

Pure functions over text; nothing here reads the clock (the caller passes `today`).
"""

import re
from datetime import date, datetime

from app.clock import TZ
from app.sources.text import stem_tokens

END_OF_DAY = (23, 59)

_MONTHS = {
    "января": 1,
    "февраля": 2,
    "марта": 3,
    "апреля": 4,
    "мая": 5,
    "июня": 6,
    "июля": 7,
    "августа": 8,
    "сентября": 9,
    "октября": 10,
    "ноября": 11,
    "декабря": 12,
}

# Each date pattern yields named groups `day`, `month` and optionally `year`.
_DATE_PATTERNS = (
    re.compile(r"(?<!\d)(?P<day>\d{1,2})\.(?P<month>\d{1,2})\.(?P<year>\d{4})(?!\d)"),
    re.compile(r"(?<!\d)(?P<year>\d{4})-(?P<month>\d{2})-(?P<day>\d{2})(?!\d)"),
    re.compile(r"(?<!\d)(?<!\d\.)(?P<day>\d{1,2})\.(?P<month>\d{1,2})(?!\d)(?!\.\d)"),
    re.compile(
        rf"(?<!\d)(?P<day>\d{{1,2}})\s+(?P<month>{'|'.join(_MONTHS)})(?!\w)"
        r"(?:\s+(?P<year>\d{4})(?!\d)(?:\s*(?:года|г\.?))?)?",
        re.IGNORECASE,
    ),
)

_COLON_TIME = re.compile(r"(?<!\d)(?P<hour>\d{1,2}):(?P<minute>\d{2})(?!\d)")
_DOT_TIME = r"(?P<hour>\d{1,2})\.(?P<minute>\d{2})(?!\d)(?!\.\d)"
_DOT_TIME_AFTER_PREPOSITION = re.compile(rf"(?<!\w)[вк]\s+{_DOT_TIME}", re.IGNORECASE)
_DOT_TIME_AFTER_DATE = re.compile(rf"(?:[\s,]+|[\s,]*(?<!\w)[вк]\s+)+{_DOT_TIME}", re.IGNORECASE)
_DOT_TIME_AFTER_DATE_VIA_PREPOSITION = re.compile(
    rf"[\s,]*(?<!\w)[вк]\s+{_DOT_TIME}", re.IGNORECASE
)
_HOUR = r"(?P<hour>\d{1,2})\s*(?:часов|часам|часа|час|ч\.?)(?!\w)"
# «N часов» is a time only after «в», «к», «до» or right after a date: «на 2 часа» is a span.
_HOUR_TIME_AFTER_PREPOSITION = re.compile(rf"(?<!\w)(?:в|к|до)\s+{_HOUR}", re.IGNORECASE)
_HOUR_TIME_AFTER_DATE = re.compile(rf"(?:[\s,]+|[\s,]*(?<!\w)(?:в|к|до)\s+)+{_HOUR}", re.IGNORECASE)


def _nearest_year(day: int, month: int, today: date) -> int | None:
    """Year of the nearest occurrence of the day and month not earlier than `today`."""
    for year in range(today.year, today.year + 8):
        try:
            candidate = date(year, month, day)
        except ValueError:  # 29 February in a non-leap year, or no such date at all
            continue
        if candidate >= today:
            return year
    return None


def _month(value: str) -> int:
    return _MONTHS[value.lower()] if not value.isdigit() else int(value)


def _date_matches(text: str, today: date) -> list[tuple[date, int, int]]:
    """Every stated date with the start and the end index of its expression.

    A `D.M` that follows a date through «в» or «к» is the time of that date, not a second
    date: «6 декабря в 9.05», «6.12 в 13.10». After a comma or a space it stays a date
    («6.12, 7.12»), and so does a lone «в 10.12».
    """
    found = sorted(_all_date_matches(text, today), key=lambda found_date: found_date[1])
    times_of_dates: set[int] = set()
    for _, start, end in found:
        if start in times_of_dates:
            continue
        match = _DOT_TIME_AFTER_DATE_VIA_PREPOSITION.match(text, end)
        if match and _valid(int(match["hour"]), int(match["minute"])):
            times_of_dates.add(match.start("hour"))
    return [found_date for found_date in found if found_date[1] not in times_of_dates]


def _all_date_matches(text: str, today: date) -> list[tuple[date, int, int]]:
    found: list[tuple[date, int, int]] = []
    for pattern in _DATE_PATTERNS:
        for match in pattern.finditer(text):
            day, month = int(match["day"]), _month(match["month"])
            stated_year = match.groupdict().get("year")
            year = int(stated_year) if stated_year else _nearest_year(day, month, today)
            if year is None:
                continue
            try:
                found.append((date(year, month, day), match.start(), match.end()))
            except ValueError:
                continue
    return found


def stated_dates(text: str, today: date) -> set[date]:
    """Dates the text states; a date without a year is its nearest one from `today`."""
    return {day for day, _, _ in _date_matches(text, today)}


def _valid(hour: int, minute: int) -> bool:
    return 0 <= hour < 24 and 0 <= minute < 60


def stated_times(text: str, today: date) -> set[tuple[int, int]]:
    """Times the text states, as (hour, minute)."""
    dates = _date_matches(text, today)
    # A `D.M` read as a date is not also a time: «к 10.12», «6.12, 7.12» (see `_date_matches`).
    date_starts = {start for _, start, _ in dates}
    times: set[tuple[int, int]] = set()
    for match in _COLON_TIME.finditer(text):
        times.add((int(match["hour"]), int(match["minute"])))
    dot_times = list(_DOT_TIME_AFTER_PREPOSITION.finditer(text))
    dot_times += [m for _, _, end in dates if (m := _DOT_TIME_AFTER_DATE.match(text, end))]
    for match in dot_times:
        if match.start("hour") not in date_starts:
            times.add((int(match["hour"]), int(match["minute"])))
    hour_times = list(_HOUR_TIME_AFTER_PREPOSITION.finditer(text))
    hour_times += [m for _, _, end in dates if (m := _HOUR_TIME_AFTER_DATE.match(text, end))]
    for match in hour_times:
        times.add((int(match["hour"]), 0))
    return {time for time in times if _valid(*time)}


def ground_deadline(
    deadline: datetime, texts: list[str], today: date
) -> tuple[datetime | None, str | None]:
    """Keep a deadline only if one of `texts` states it.

    The date must be stated; the time must be stated in a text that states the date,
    otherwise it becomes 23:59. Returns the deadline to save and a detail code.
    """
    local = deadline.astimezone(TZ)
    dated = [text for text in texts if local.date() in stated_dates(text, today)]
    if not dated:
        return None, "deadline_ignored"
    time = (local.hour, local.minute)
    if time == END_OF_DAY or any(time in stated_times(text, today) for text in dated):
        return local, None
    end_of_day = local.replace(hour=END_OF_DAY[0], minute=END_OF_DAY[1], second=0, microsecond=0)
    return end_of_day, "deadline_time_defaulted"


def asks_deadline(text: str) -> bool:
    """Whether the text asks about a deadline: «дедлайн», «срок», or «когда» with «сда…»."""
    stems = stem_tokens(text)
    if "дедлайн" in stems or "срок" in stems:
        return True
    return "когд" in stems and any(stem.startswith("сда") for stem in stems)
