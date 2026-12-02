"""Serve the built web client (`web/dist`) on the same origin as the API.

The client is the router's fallback: it answers only requests that no API route claims,
so `/api/*` keeps its JSON 404 and 405 answers.
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.requests import Request
from starlette.types import Receive, Scope, Send

from app.api.errors import error_response

SECURITY_HEADERS = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"}
NO_CACHE = "no-cache"
IMMUTABLE = "public, max-age=31536000, immutable"
# Longer names or paths than a file system holds are answered alike on every system.
NAME_MAX = 255
PATH_MAX = 4096


def _is_api(path: str) -> bool:
    return path == "/api" or path.startswith("/api/")


def _not_found() -> Response:
    response = error_response(404, "not_found")
    response.headers.update(SECURITY_HEADERS)
    return response


def _answer(root: Path, index: Path, method: str, path: str) -> Response:
    if method not in ("GET", "HEAD"):
        return _not_found()
    relative = path.lstrip("/")
    encoded = relative.encode("utf-8", "surrogateescape")
    if len(encoded) > PATH_MAX or any(len(part) > NAME_MAX for part in encoded.split(b"/")):
        return _not_found()
    try:
        target = (root / relative).resolve()
        if not target.is_relative_to(root):
            # A path that leaves the build is never answered, not even with the page.
            return _not_found()
        is_file = target.is_file()
    except (OSError, ValueError):
        # An over-long name or path, a NUL byte: nothing the build can hold.
        return _not_found()
    if is_file:
        cache = IMMUTABLE if target.is_relative_to(root / "assets") else NO_CACHE
        return FileResponse(target, headers={**SECURITY_HEADERS, "Cache-Control": cache})
    if relative.startswith("assets/"):
        # A missing hashed file must not be answered with HTML.
        return _not_found()
    # A client-side route: the page decides what to show.
    return FileResponse(index, headers={**SECURITY_HEADERS, "Cache-Control": NO_CACHE})


def mount_web_client(app: FastAPI, dist: Path) -> None:
    """Answer the client's files and routes from `dist`, or a note on `/` when it is not built."""
    root = dist.resolve()
    index = root / "index.html"

    if not index.is_file():

        @app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
        def not_built() -> JSONResponse:
            return JSONResponse(
                {
                    "detail": "Веб-клиент не собран: соберите web/ (npm run build) "
                    "или укажите WEB_DIST.",
                    "api": "/api",
                    "health": "/api/health",
                },
                headers=SECURITY_HEADERS,
            )

        return

    async def serve(scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await app.router.not_found(scope, receive, send)
            return
        request = Request(scope)
        if _is_api(request.url.path):
            # The API's own 404, exactly as it is without the web client.
            await app.router.not_found(scope, receive, send)
            return
        response = _answer(root, index, request.method, request.url.path)
        await response(scope, receive, send)

    # Called only when no route matches, so wrong methods on API routes stay 405.
    app.router.default = serve
