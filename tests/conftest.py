from datetime import datetime

import pytest

from app.clock import TZ, FixedClock

STAND_NOW = datetime(2026, 12, 2, 8, 0, tzinfo=TZ)


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(STAND_NOW)
