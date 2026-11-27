"""FastAPI application factory."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.api.deps import REQUEST_ID_HEADER, RequestIdMiddleware
from app.api.errors import install_error_handlers
from app.api.routes import api_router
from app.clock import make_clock
from app.config import Settings, get_settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo
from app.llm.client import GatewayLLM, LLMClient
from app.llm.toolcalling import make_strategy


def _prepare_database(settings: Settings, app: FastAPI) -> None:
    conn = connect(settings.db_path)
    try:
        init_schema(conn)
        if conn.execute("SELECT COUNT(*) FROM teachers").fetchone()[0] == 0:
            reset_demo(conn, app.state.clock)
    finally:
        conn.close()


def create_app(settings: Settings | None = None, *, llm: LLMClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Помощник преподавателя")
    app.state.settings = settings
    app.state.clock = make_clock(settings)
    # Startup runs eagerly, so `TestClient(app)` works without a lifespan context.
    _prepare_database(settings, app)
    app.state.agent = Agent(
        llm=llm or GatewayLLM(settings),
        strategy=make_strategy(settings),
        registry=build_registry(),
        turn_budget_seconds=settings.agent_turn_budget_seconds,
    )

    install_error_handlers(app)
    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[REQUEST_ID_HEADER],
    )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "now": app.state.clock.now().isoformat()}

    app.include_router(api_router)

    frontend = Path(__file__).resolve().parents[2] / "web" / "dist"
    if (frontend / "index.html").is_file():

        @app.get("/", include_in_schema=False)
        def index() -> FileResponse:
            return FileResponse(frontend / "index.html")

        app.mount("/assets", StaticFiles(directory=frontend / "assets"), name="frontend-assets")
    return app
