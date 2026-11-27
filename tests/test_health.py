from fastapi.testclient import TestClient

from app.api.main import create_app
from app.config import Settings


def test_health_reports_stand_time(tmp_path):
    app = create_app(
        Settings(
            _env_file=None, db_path=tmp_path / "health.db", stand_now="2026-12-02T08:00:00+09:00"
        )
    )
    r = TestClient(app).get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "now": "2026-12-02T08:00:00+09:00"}
