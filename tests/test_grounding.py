from datetime import date, datetime

import pytest

from app.agent.grounding import asks_deadline, ground_deadline, stated_dates, stated_times
from app.clock import TZ

TODAY = date(2026, 12, 2)
DEC6 = date(2026, 12, 6)


@pytest.mark.parametrize(
    "text",
    [
        "срок 06.12.2026",
        "срок 6.12.2026",
        "срок 2026-12-06",
        "срок 06.12",
        "срок 6.12",
        "до 6 декабря",
        "до 6 декабря 2026",
        "до 6 Декабря 2026 года",
    ],
)
def test_each_date_form_is_recognised(text):  # I5
    assert DEC6 in stated_dates(text, TODAY)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("срок 06.12", date(2026, 12, 6)),
        ("срок 01.12", date(2027, 12, 1)),
        ("срок 1 декабря", date(2027, 12, 1)),
    ],
)
def test_short_date_takes_the_nearest_year(text, expected):  # I5
    assert stated_dates(text, TODAY) == {expected}


@pytest.mark.parametrize(
    "text", ["версия 1.06.12.3", "код 106.12", "номер 06.123", "31.02.2026", "в 18.00"]
)
def test_numbers_that_are_not_dates(text):  # I5
    assert DEC6 not in stated_dates(text, TODAY)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("в 18:00", (18, 0)),
        ("до 8:00", (8, 0)),
        ("в 18.00", (18, 0)),
        ("к 9.30", (9, 30)),
        ("до 06.12.2026, 18.00", (18, 0)),
        ("до 6 декабря в 18.00", (18, 0)),
        ("6.12 18.30", (18, 30)),
        ("в 18 часов", (18, 0)),
        ("до 18 ч", (18, 0)),
    ],
)
def test_each_time_form_is_recognised(text, expected):  # I5
    assert expected in stated_times(text, TODAY)


@pytest.mark.parametrize("text", ["версия 18.00", "оценка 4.50", "118:00", "в 25:00"])
def test_dotted_numbers_without_context_are_not_times(text):  # I5
    assert stated_times(text, TODAY) == set()


@pytest.mark.parametrize(
    ("text", "dates", "times"),
    [
        ("к 10.12", {date(2026, 12, 10)}, set()),
        ("6.12, 7.12", {DEC6, date(2026, 12, 7)}, set()),
        ("в 10.12", {date(2026, 12, 10)}, set()),
        ("на 2 часа", set(), set()),
        ("6 маяков", set(), set()),
        ("Срок сдачи 06.12.2026 в 18:00", {DEC6}, {(18, 0)}),
        ("до 6 декабря 18:00", {DEC6}, {(18, 0)}),
        ("в пятницу в 18:00", set(), {(18, 0)}),
        ("6 декабря, 18 ч", {DEC6}, {(18, 0)}),
        ("к 18 часам", set(), {(18, 0)}),
        ("в 9.11", {date(2027, 11, 9)}, set()),
    ],
)
def test_a_date_is_not_also_a_time_and_counts_are_not_times(text, dates, times):
    assert (stated_dates(text, TODAY), stated_times(text, TODAY)) == (dates, times)


def _deadline(day, hour, minute):
    return datetime(2026, 12, day, hour, minute, tzinfo=TZ)


def test_dotted_time_after_date_is_kept():  # I5
    kept, code = ground_deadline(_deadline(6, 18, 0), ["до 06.12.2026, 18.00"], TODAY)
    assert (kept, code) == (_deadline(6, 18, 0), None)


def test_morning_time_after_genitive_date_is_kept():  # I5
    kept, code = ground_deadline(_deadline(6, 8, 0), ["срок 6 декабря в 8:00"], TODAY)
    assert (kept, code) == (_deadline(6, 8, 0), None)


@pytest.mark.parametrize(
    ("text", "hour", "minute"),
    [("до 6 декабря в 13.10", 13, 10), ("6 декабря в 9.05", 9, 5), ("6.12 в 13.10", 13, 10)],
)
def test_a_dotted_time_after_a_date_through_v_or_k_is_kept(text, hour, minute):
    assert stated_dates(text, TODAY) == {DEC6}
    assert ground_deadline(_deadline(6, hour, minute), [text], TODAY) == (
        _deadline(6, hour, minute),
        None,
    )


def test_time_must_be_stated_with_the_date():  # I5
    texts = ["срок 6 декабря", "созвон в 18:00"]
    assert ground_deadline(_deadline(6, 18, 0), texts, TODAY) == (
        _deadline(6, 23, 59),
        "deadline_time_defaulted",
    )
    assert ground_deadline(_deadline(7, 18, 0), texts, TODAY) == (None, "deadline_ignored")


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Какой дедлайн практики для ИС-21?", True),
        ("Какие сроки сдачи?", True),
        ("Когда сдавать практику?", True),
        ("Что сдавать по JOIN?", False),
        ("Что у меня сегодня?", False),
    ],
)
def test_asks_deadline(text, expected):
    assert asks_deadline(text) is expected
