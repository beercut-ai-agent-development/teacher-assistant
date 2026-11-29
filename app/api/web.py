"""Serve the built web client (`web/dist`) on the same origin as the API.

The client is the router's fallback: it answers only requests that no API route claims,
so `/api/*` keeps its JSON 404 and 405 answers.
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.types import Receive, Scope, Send

SECURITY_HEADERS = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"}
NO_CACHE = "no-cache"
IMMUTABLE = "public, max-age=31536000, immutable"


def _is_api(path: str) -> bool:
    return path == "/api" or path.startswith("/api/")


def mount_web_client(app: FastAPI, dist: Path) -> None:
    """Answer the client's files and routes from `dist`, or a note on `/` when it is not built."""
    root = dist.resolve()
    index = root / "index.html"

    if not index.is_file():

        @app.get("/", include_in_schema=False)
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
        path = request.url.path
        if request.method not in ("GET", "HEAD") or _is_api(path):
            raise HTTPException(status_code=404)
        relative = path.lstrip("/")
        try:
            target = (root / relative).resolve()
        except (OSError, ValueError):
            raise HTTPException(status_code=404) from None
        if not target.is_relative_to(root):
            # A path that leaves the build is never answered, not even with the page.
            raise HTTPException(status_code=404)
        if target.is_file():
            cache = IMMUTABLE if target.is_relative_to(root / "assets") else NO_CACHE
            response = FileResponse(target, headers={**SECURITY_HEADERS, "Cache-Control": cache})
        elif relative.startswith("assets/"):
            # A missing hashed file must not be answered with HTML.
            raise HTTPException(status_code=404)
        else:
            # A client-side route: the page decides what to show.
            response = FileResponse(index, headers={**SECURITY_HEADERS, "Cache-Control": NO_CACHE})
        await response(scope, receive, send)

    # Called only when no route matches, so wrong methods on API routes stay 405.
    app.router.default = serve
