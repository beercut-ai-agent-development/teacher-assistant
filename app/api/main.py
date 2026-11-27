"""FastAPI application factory."""

from fastapi import FastAPI

from app.clock import make_clock
from app.config import Settings, get_settings


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Помощник преподавателя")
    app.state.settings = settings
    app.state.clock = make_clock(settings)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "now": app.state.clock.now().isoformat()}

    return app
