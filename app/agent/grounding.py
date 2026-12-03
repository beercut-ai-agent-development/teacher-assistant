"""Deadline grounding: which dates and times a text states, and whether a deadline is stated.

Pure functions over text; nothing here reads the clock (the caller passes `today`).
"""

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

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


# --- the deadline a text names, relative to today --------------------------------------------

# A weekday in the cases a deadline takes: nominative, genitive («до пятницы»), dative («к
# пятнице») and accusative («на пятницу»). «В пятницу» is not read: a lesson or an event is on
# a day said that way too.
_WEEKDAY_FORMS = (
    ("понедельник", "понедельника", "понедельнику", "понедельник"),
    ("вторник", "вторника", "вторнику", "вторник"),
    ("среда", "среды", "среде", "среду"),
    ("четверг", "четверга", "четвергу", "четверг"),
    ("пятница", "пятницы", "пятнице", "пятницу"),
    ("суббота", "субботы", "субботе", "субботу"),
    ("воскресенье", "воскресенья", "воскресенью", "воскресенье"),
)
_NOMINATIVE, _GENITIVE, _DATIVE, _ACCUSATIVE = range(4)
_WEEKDAY_CASES: dict[str, tuple[int, set[int]]] = {}
for _weekday, _forms in enumerate(_WEEKDAY_FORMS):
    for _case, _form in enumerate(_forms):
        _WEEKDAY_CASES.setdefault(_form, (_weekday, set()))[1].add(_case)
_DAY_WORDS = {"сегодня": 0, "завтра": 1, "послезавтра": 2}
# The cases a preposition takes; "" is no preposition, right after a deadline word.
_PREPOSITION_CASES = {
    "до": {_GENITIVE},
    "не позднее": {_GENITIVE},
    "к": {_DATIVE},
    "ко": {_DATIVE},
    "по": {_ACCUSATIVE},
    "на": {_ACCUSATIVE},
    "": {_NOMINATIVE, _ACCUSATIVE},
}
# «до», «к» and «по» name a deadline by themselves. «На» does only after a deadline word earlier
# in the sentence («перенеси срок на среду», not «план занятия на среду»); no preposition only
# right after one («срок: пятница», «сдать завтра»).
_WEAK_PREPOSITIONS = frozenset({"на", ""})
_COUNTS = {
    "один": 1,
    "одну": 1,
    "два": 2,
    "две": 2,
    "пару": 2,
    "три": 3,
    "четыре": 4,
    "пять": 5,
    "шесть": 6,
    "семь": 7,
    "восемь": 8,
    "девять": 9,
    "десять": 10,
}
_PREPOSITION = r"(?P<prep>не\s+позднее|до|ко|к|по|на)"
_DAY_NAME = re.compile(
    rf"(?<!\w)(?:{_PREPOSITION}\s+)?(?P<day>{'|'.join([*_WEEKDAY_CASES, *_DAY_WORDS])})(?!\w)",
    re.IGNORECASE,
)
_WEEK_END = re.compile(
    r"(?<!\w)(?:(?:до|не\s+позднее)\s+конца|к\s+концу)\s+(?:этой\s+)?недели(?!\w)", re.IGNORECASE
)
_IN_DAYS = re.compile(
    rf"(?<!\w)через\s+(?:(?P<count>\d{{1,2}}|{'|'.join(_COUNTS)})\s+)?"
    r"(?P<unit>день|дня|дней|неделю|недели|недель)(?!\w)",
    re.IGNORECASE,
)
_PREPOSITION_BEFORE = re.compile(rf"(?<!\w){_PREPOSITION}\s+$", re.IGNORECASE)
_DEADLINE_WORD = re.compile(r"(?<!\w)(?:срок|дедлайн|сда[вдейлмнстчшю])\w*", re.IGNORECASE)
_DEADLINE_WORD_BEFORE = re.compile(rf"{_DEADLINE_WORD.pattern}\s*[:—–-]?\s*$", re.IGNORECASE)
_SENTENCE_BREAK = re.compile(r"[.!?;…](?=\s)|\n")
# The time right after the date of a deadline: «18:00», «в 18:00», «, 18:00», «в 18.00»,
# «до 18 часов». A dotted «10.12» without «в», «к» or «до» is a date, not a time.
_TIME_AFTER = re.compile(
    r"[ \t]*,?[ \t]*(?:"
    r"(?:(?:в|к|до)\s+)?(?P<hour>\d{1,2}):(?P<minute>\d{2})(?!\d)"
    r"|(?P<dot_prep>(?:в|к|до)\s+)?(?P<dot_hour>\d{1,2})\.(?P<dot_minute>\d{2})(?!\d)(?!\.\d)"
    r"|(?:(?:в|к|до)\s+)?(?P<whole_hour>\d{1,2})\s*(?:часов|часам|часа|час|ч\.?)(?!\w)"
    r")",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class NamedDeadline:
    """A deadline in the teacher's words, resolved on the turn's date."""

    at: datetime  # Asia/Yakutsk; 23:59 when the words name no time
    phrase: str  # the words, as written: «до пятницы 18:00»
    relative: bool  # computed from a weekday, «завтра», «через …» or «до конца недели»
    time_stated: bool
    same_weekday: bool  # a weekday named on that weekday: the one a week later


@dataclass(frozen=True)
class _Found:
    day: date
    start: int
    end: int
    preposition: str  # normalised; "" when there is none
    relative: bool
    same_weekday: bool = False


def _preposition(value: str | None) -> str:
    return " ".join((value or "").lower().split())


def _days_ahead(weekday: int, today: date) -> int:
    """Days to the next such weekday; on that very weekday, a week."""
    return (weekday - today.weekday()) % 7 or 7


def _relative_days(text: str, today: date) -> list[_Found]:
    found = []
    for match in _DAY_NAME.finditer(text):
        word, preposition = match["day"].lower(), _preposition(match["prep"])
        if word in _DAY_WORDS:
            day, same = today + timedelta(days=_DAY_WORDS[word]), False
        else:
            weekday, cases = _WEEKDAY_CASES[word]
            if not cases & _PREPOSITION_CASES[preposition]:
                continue
            ahead = _days_ahead(weekday, today)
            day, same = today + timedelta(days=ahead), ahead == 7
        found.append(_Found(day, match.start(), match.end(), preposition, True, same))
    for match in _WEEK_END.finditer(text):
        sunday = today + timedelta(days=(6 - today.weekday()) % 7)
        found.append(_Found(sunday, match.start(), match.end(), "до", True))
    for match in _IN_DAYS.finditer(text):
        count = match["count"]
        number = 1 if count is None else int(count) if count.isdigit() else _COUNTS[count.lower()]
        days = number * (7 if match["unit"].lower().startswith("недел") else 1)
        found.append(_Found(today + timedelta(days=days), match.start(), match.end(), "до", True))
    return found


def _absolute_days(text: str, today: date) -> list[_Found]:
    found = []
    for day, start, end in _date_matches(text, today):
        before = _PREPOSITION_BEFORE.search(text, 0, start)
        if before is None:
            found.append(_Found(day, start, end, "", False))
        else:
            found.append(_Found(day, before.start(), end, _preposition(before["prep"]), False))
    return found


def _time_after(text: str, end: int) -> tuple[time, int] | None:
    """The time stated right after a deadline's date, and where it ends."""
    match = _TIME_AFTER.match(text, end)
    if match is None:
        return None
    if match["hour"] is not None:
        hour, minute = int(match["hour"]), int(match["minute"])
    elif match["dot_hour"] is not None:
        hour, minute = int(match["dot_hour"]), int(match["dot_minute"])
        if match["dot_prep"] is None and hour >= 1 and 1 <= minute <= 12:
            return None  # «до пятницы 10.12»: a date, not a time
    else:
        hour, minute = int(match["whole_hour"]), 0
    return (time(hour, minute), match.end()) if _valid(hour, minute) else None


def _names_deadline(text: str, found: _Found) -> bool:
    """Whether a weak expression is a deadline: a deadline word right before it, or earlier in
    its sentence for «на»."""
    if found.preposition == "":
        return _DEADLINE_WORD_BEFORE.search(text, 0, found.start) is not None
    breaks = [match.end() for match in _SENTENCE_BREAK.finditer(text, 0, found.start)]
    return _DEADLINE_WORD.search(text, breaks[-1] if breaks else 0, found.start) is not None


def named_deadline(text: str, today: date) -> NamedDeadline | None:
    """The deadline the text names, resolved on `today`; None if it names none or several.

    Read: «до/к/по» or «не позднее» a weekday (the next one; on that weekday, the one a week
    later), «сегодня», «завтра», «послезавтра» or a date; «до конца недели» (Sunday); «через
    N дней/недель». «На» or no preposition count only after a deadline word («срок», «дедлайн»,
    «сдать»). A time right after the date is kept («до пятницы 18:00»), otherwise 23:59. Of
    several, the ones with «до/к/по» win; two different deadlines left give None.
    """
    relative = [(found, _time_after(text, found.end)) for found in _relative_days(text, today)]
    # A date that is the time of a weekday («до пятницы к 12.10») is no date of its own.
    taken = [(found.start, found.end if at is None else at[1]) for found, at in relative]
    absolute = [
        (found, _time_after(text, found.end))
        for found in _absolute_days(text, today)
        if not any(start <= found.start < end for start, end in taken)
    ]
    candidates = []
    for found, stated in sorted([*relative, *absolute], key=lambda item: item[0].start):
        weak = found.preposition in _WEAK_PREPOSITIONS
        if weak and not _names_deadline(text, found):
            continue
        at_time, end = stated if stated is not None else (time(*END_OF_DAY), found.end)
        deadline = NamedDeadline(
            at=datetime.combine(found.day, at_time, tzinfo=TZ),
            phrase=text[found.start : end].strip(),
            relative=found.relative,
            time_stated=stated is not None,
            same_weekday=found.same_weekday,
        )
        candidates.append((weak, deadline))
    strong = [deadline for weak, deadline in candidates if not weak]
    chosen = strong or [deadline for _, deadline in candidates]
    if len({deadline.at for deadline in chosen}) != 1:
        return None
    return chosen[0]


def deadline_dates(text: str, today: date) -> set[date]:
    """The dates the text states, and the date of the deadline it names in words."""
    named = named_deadline(text, today)
    return stated_dates(text, today) | (set() if named is None else {named.at.date()})


def ground_deadline(
    deadline: datetime, texts: list[str], today: date
) -> tuple[datetime | None, str | None]:
    """Keep a deadline only if one of `texts` states it.

    The date must be stated; the time must be stated in a text that states the date,
    otherwise it becomes 23:59. A deadline a text names in words («до пятницы 18:00») is
    stated with its time. Returns the deadline to save and a detail code.
    """
    local = deadline.astimezone(TZ)
    if any((named := named_deadline(text, today)) and named.at == local for text in texts):
        return local, None
    dated = [text for text in texts if local.date() in deadline_dates(text, today)]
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
