"""Per-request dependencies: request id, one SQLite connection, services and the teacher."""

import logging
import re
import sqlite3
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.agent.deps import AgentDeps, build_deps
from app.api.errors import ApiError, error_response
from app.clock import real_now
from app.db.connection import connect
from app.ids import new_id

REQUEST_ID_HEADER = "X-Request-ID"
logger = logging.getLogger("app.api")
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
# Measured in real time: the stand's clock is fixed for the schedule, not for sessions.
SESSION_MAX_AGE = timedelta(hours=12)


class RequestIdMiddleware:
    """Give every request a valid id (a valid incoming one, else a new one) and echo it."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        incoming = next(
            (
                value.decode("latin-1")
                for key, value in scope["headers"]
                if key.decode("latin-1").lower() == REQUEST_ID_HEADER.lower()
            ),
            "",
        )
        request_id = incoming if _REQUEST_ID_RE.fullmatch(incoming) else new_id("req")
        scope.setdefault("state", {})["request_id"] = request_id

        started = False

        async def send_with_id(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                headers = list(message.get("headers", []))
                headers.append((REQUEST_ID_HEADER.encode("latin-1"), request_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self._app(scope, receive, send_with_id)
        except Exception as exc:
            # Handled here, inside CORS, so a 500 still carries CORS and request-id headers.
            # Only the class name is logged: exception text may contain user data.
            logger.error("unhandled %s request_id=%s", type(exc).__name__, request_id)
            if started:
                raise
            await error_response(500, "internal_error")(scope, receive, send_with_id)


def get_request_id(request: Request) -> str:
    return request.state.request_id


def get_conn(request: Request) -> Iterator[sqlite3.Connection]:
    settings = request.app.state.settings
    # Rows changed through this connection, rolled-back ones included: the error handler
    # offers "repeat" only to a request that changed nothing. A busy `connect` changed nothing.
    request.state.db_changed = False
    conn = connect(settings.db_path, settings.db_busy_timeout_ms)
    changes_at_open = conn.total_changes
    try:
        yield conn
    finally:
        request.state.db_changed = conn.total_changes != changes_at_open
        conn.close()


Conn = Annotated[sqlite3.Connection, Depends(get_conn)]


def get_deps(request: Request, conn: Conn) -> AgentDeps:
    settings = request.app.state.settings
    return build_deps(conn, request.app.state.clock, public_base_url=settings.public_base_url)


_bearer = HTTPBearer(auto_error=False)


def _expired(created_at: str) -> bool:
    """Older than `SESSION_MAX_AGE`; a malformed or naive stamp counts as expired."""
    try:
        return real_now() - datetime.fromisoformat(created_at) > SESSION_MAX_AGE
    except (TypeError, ValueError):
        return True


def get_teacher_id(
    conn: Conn,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str:
    if credentials is None:
        raise ApiError(401, "unauthorized")
    row = conn.execute(
        "SELECT teacher_id, created_at FROM sessions WHERE token = ?", (credentials.credentials,)
    ).fetchone()
    if row is None or _expired(row["created_at"]):
        raise ApiError(401, "unauthorized")
    return row["teacher_id"]


Deps = Annotated[AgentDeps, Depends(get_deps)]
TeacherId = Annotated[str, Depends(get_teacher_id)]
RequestId = Annotated[str, Depends(get_request_id)]
