from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.agent.deps import build_deps
from app.api.main import create_app
from app.clock import TZ, FixedClock
from app.config import Settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo
from app.llm.client import ScriptedLLM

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


@pytest.fixture
def api(tmp_path):
    def build(script=(), **settings):
        llm = ScriptedLLM(list(script))
        app = create_app(
            Settings(
                _env_file=None,
                db_path=tmp_path / "api.db",
                stand_now="2026-12-02T08:00:00+09:00",
                llm_tool_mode="native",
                **settings,
            ),
            llm=llm,
        )
        return TestClient(app), llm

    return build
