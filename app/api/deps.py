"""Per-request dependencies: request id, one SQLite connection, services and the teacher."""

import re
import sqlite3
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.agent.deps import AgentDeps, build_deps
from app.api.errors import ApiError
from app.db.connection import connect
from app.ids import new_id

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")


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

        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.append((REQUEST_ID_HEADER.encode("latin-1"), request_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        await self._app(scope, receive, send_with_id)


def get_request_id(request: Request) -> str:
    return request.state.request_id


def get_conn(request: Request) -> Iterator[sqlite3.Connection]:
    conn = connect(request.app.state.settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


Conn = Annotated[sqlite3.Connection, Depends(get_conn)]


def get_deps(request: Request, conn: Conn) -> AgentDeps:
    return build_deps(conn, request.app.state.clock)


_bearer = HTTPBearer(auto_error=False)


def get_teacher_id(
    conn: Conn,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str:
    if credentials is None:
        raise ApiError(401, "unauthorized")
    row = conn.execute(
        "SELECT teacher_id FROM sessions WHERE token = ?", (credentials.credentials,)
    ).fetchone()
    if row is None:
        raise ApiError(401, "unauthorized")
    return row["teacher_id"]


Deps = Annotated[AgentDeps, Depends(get_deps)]
TeacherId = Annotated[str, Depends(get_teacher_id)]
RequestId = Annotated[str, Depends(get_request_id)]
