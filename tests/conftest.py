from datetime import datetime

import pytest

from app.agent.deps import build_deps
from app.clock import TZ, FixedClock
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo

STAND_NOW = datetime(2026, 12, 2, 8, 0, tzinfo=TZ)


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(STAND_NOW)


@pytest.fixture
def conn(tmp_path, clock):
    c = connect(tmp_path / "test.db")
    init_schema(c)
    reset_demo(c, clock)
    yield c
    c.close()


@pytest.fixture
def deps(conn, clock):
    return build_deps(conn, clock)
