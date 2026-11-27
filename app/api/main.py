"""FastAPI application factory."""

from contextlib import closing

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.agent.coursework import CourseworkError
from app.api.routes.coursework import router
from app.clock import make_clock
from app.config import Settings, get_settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Помощник преподавателя")
    app.state.settings = settings
    app.state.clock = make_clock(settings)

    with closing(connect(settings.db_path)) as conn:
        init_schema(conn)
        if not conn.execute("SELECT 1 FROM teachers LIMIT 1").fetchone():
            reset_demo(conn, app.state.clock)
    app.include_router(router)

    @app.exception_handler(CourseworkError)
    async def coursework_error(_request: Request, exc: CourseworkError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"error": {"code": exc.code, "message": str(exc), "details": {}}},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "validation_error",
                    "message": "Проверь поля запроса.",
                    "details": {},
                }
            },
        )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "now": app.state.clock.now().isoformat()}

    return app
