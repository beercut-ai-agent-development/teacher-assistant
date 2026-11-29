from datetime import date, datetime, timedelta

import pytest

from app.clock import (
    TZ,
    FixedClock,
    SystemClock,
    make_clock,
    parse_local_datetime,
    real_now,
    resolve_period,
)
from app.config import Settings


def test_fixed_clock_returns_stand_time(clock):
    assert clock.now().isoformat() == "2026-12-02T08:00:00+09:00"


def test_naive_stand_time_is_yakutsk():
    assert FixedClock(datetime(2026, 12, 2, 8, 0)).now().isoformat() == "2026-12-02T08:00:00+09:00"


def test_resolve_period(clock):
    now = clock.now()
    assert resolve_period("today", now) == (date(2026, 12, 2), date(2026, 12, 2))
    assert resolve_period("tomorrow", now) == (date(2026, 12, 3), date(2026, 12, 3))
    assert resolve_period("week", now) == (date(2026, 12, 2), date(2026, 12, 8))


@pytest.mark.parametrize(
    "value",
    ["06.12.2026 18:00", "06.12.2026 в 18:00", "2026-12-06T18:00", "2026-12-06T18:00:00+09:00"],
)
def test_parse_local_datetime(value):
    assert parse_local_datetime(value).isoformat() == "2026-12-06T18:00:00+09:00"


def test_parse_date_only_means_end_of_day():
    assert parse_local_datetime("06.12.2026").isoformat() == "2026-12-06T23:59:00+09:00"


@pytest.mark.parametrize("value", ["завтра", "", "32.13.2026 10:00"])
def test_parse_local_datetime_rejects_garbage(value):
    with pytest.raises(ValueError):
        parse_local_datetime(value)


def test_empty_env_values_become_none():
    s = Settings(_env_file=None, gigachat_api_key="", stand_now="", demo_access_code="")
    assert s.gigachat_api_key is None and s.stand_now is None and s.demo_access_code is None


def test_system_clock_is_aware_yakutsk_time():
    now = SystemClock().now()
    assert now.tzinfo is TZ
    assert abs(now - datetime.now(TZ)) < timedelta(seconds=5)


def test_real_now_ignores_the_fixed_stand_time():
    assert abs(real_now() - datetime.now(TZ)) < timedelta(seconds=5)
    assert real_now().tzinfo is TZ


def test_make_clock_is_fixed_with_stand_now_and_system_without():
    fixed = make_clock(Settings(_env_file=None, stand_now="2026-12-02T08:00:00+09:00"))
    assert isinstance(fixed, FixedClock)
    assert fixed.now().isoformat() == "2026-12-02T08:00:00+09:00"
    assert isinstance(make_clock(Settings(_env_file=None, stand_now="")), SystemClock)


def test_naive_stand_now_in_settings_is_yakutsk():
    settings = Settings(_env_file=None, stand_now="2026-12-02T08:00:00")
    assert settings.stand_now.tzinfo is TZ
    assert make_clock(settings).now().isoformat() == "2026-12-02T08:00:00+09:00"
