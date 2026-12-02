"""FastAPI application factory."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.agent.fallback import FallbackLLM
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.api.deps import REQUEST_ID_HEADER, RequestIdMiddleware
from app.api.errors import install_error_handlers
from app.api.routes import api_router
from app.api.routes.model import ModelUsage
from app.api.web import mount_web_client
from app.clock import make_clock
from app.config import Settings, get_settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo
from app.llm.client import GatewayLLM, LLMClient
from app.sources.materials import MaterialsStore


def _prepare_database(settings: Settings, app: FastAPI) -> None:
    conn = connect(settings.db_path, settings.db_busy_timeout_ms)
    try:
        init_schema(conn)
        if conn.execute("SELECT COUNT(*) FROM teachers").fetchone()[0] == 0:
            reset_demo(conn, app.state.clock)
        # An index stemmed by an older version would miss words the new stems join.
        MaterialsStore(conn, app.state.clock).rebuild_index_if_stale()
    finally:
        conn.close()


def _model_client(settings: Settings, llm: LLMClient | None) -> LLMClient:
    """The injected client or the gateway, or the offline stand-in, with its optional fallback."""
    if llm is None:
        if settings.llm_offline:
            return OfflineLLM()
        # In fallback mode the stand-in is the retry: the gateway gets one attempt.
        retries = 0 if settings.llm_fallback_offline else settings.llm_max_retries
        llm = GatewayLLM(settings.model_copy(update={"llm_max_retries": retries}))
    if settings.llm_fallback_offline:
        llm = FallbackLLM(llm, OfflineLLM())
    return llm


def create_app(settings: Settings | None = None, *, llm: LLMClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Помощник преподавателя")
    app.state.settings = settings
    app.state.clock = make_clock(settings)
    app.state.model_usage = ModelUsage(settings)
    # Startup runs eagerly, so `TestClient(app)` works without a lifespan context.
    _prepare_database(settings, app)
    app.state.agent = Agent(
        llm=_model_client(settings, llm),
        registry=build_registry(),
        constrained=settings.llm_json_schema,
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
    mount_web_client(app, settings.web_dist)
    return app
