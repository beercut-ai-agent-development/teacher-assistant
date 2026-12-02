"""Uniform error responses: `{"error": {"code", "message", "details"}}` with Russian messages."""

import logging
import sqlite3
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.access import AccessDenied
from app.agent import render
from app.drafts import DraftNotFound
from app.files import FileNotFound
from app.publication import PublicationError
from app.sources.schedule import SourceUnavailable
from app.submissions import SubmissionNotFound

logger = logging.getLogger("app.api")

MESSAGES: dict[str, str] = {
    "unauthorized": "Требуется вход: токен отсутствует или недействителен.",
    "invalid_credentials": "Неверный преподаватель или код доступа.",
    "course_forbidden": "Нет доступа к этому курсу.",
    "publish_forbidden": "Нет права публиковать в этом курсе.",
    "draft_not_found": "Черновик не найден.",
    "preview_not_found": "Предпросмотр публикации не найден.",
    "conversation_not_found": "Диалог не найден.",
    "document_not_found": "Документ не найден.",
    "submission_not_found": "Работа не найдена.",
    "submission_too_large": "Работа больше 64 КБ.",
    "submission_not_text": "Работа должна быть текстом в кодировке UTF-8.",
    "file_not_found": "Файл не найден.",
    "source_not_found": "Раздел источника не найден: возможно, заголовок изменился.",
    "stale_confirmation": "Подтверждение относится к устаревшей версии черновика. "
    "Ничего не опубликовано.",
    "already_published": "Эта версия уже опубликована.",
    "deadline_required": "Для задания нужен срок сдачи.",
    "deadline_in_past": "Срок сдачи уже прошёл.",
    "group_required": "Не указана учебная группа.",
    "not_publishable": "Этот тип черновика не публикуется.",
    "source_unavailable": "Источник данных временно недоступен.",
    "database_busy": "Стенд сейчас занят другим запросом. Повторите через несколько секунд.",
    "validation_error": "Некорректный запрос.",
    "not_found": "Ресурс не найден.",
    "method_not_allowed": "Метод не поддерживается.",
    "http_error": "Ошибка запроса.",
    "internal_error": "Внутренняя ошибка сервера.",
}

_PUBLICATION_STATUS = {
    "preview_not_found": 404,
    "stale_confirmation": 409,
    "already_published": 409,
}
_HTTP_CODES = {404: "not_found", 405: "method_not_allowed"}
_SOURCE_UNAVAILABLE = {
    "schedule": render.SCHEDULE_UNAVAILABLE,
    "materials": render.MATERIALS_UNAVAILABLE,
}


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(code)
        self.status_code = status_code
        self.code = code
        self.message = message or MESSAGES.get(code, MESSAGES["http_error"])
        self.details: dict[str, Any] = details or {}


def error_response(
    status_code: int, code: str, message: str | None = None, details: dict[str, Any] | None = None
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "code": code,
                "message": message or MESSAGES.get(code, MESSAGES["http_error"]),
                "details": details or {},
            }
        },
    )


async def _api_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, ApiError)
    return error_response(exc.status_code, exc.code, exc.message, exc.details)


async def _access_denied(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, AccessDenied)
    return error_response(403, exc.code)


async def _publication_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, PublicationError)
    return error_response(_PUBLICATION_STATUS.get(exc.code, 422), exc.code, details=exc.details)


async def _draft_not_found(_: Request, exc: Exception) -> JSONResponse:
    return error_response(404, "draft_not_found")


async def _submission_not_found(_: Request, exc: Exception) -> JSONResponse:
    return error_response(404, "submission_not_found")


async def _file_not_found(_: Request, exc: Exception) -> JSONResponse:
    return error_response(404, "file_not_found")


async def _source_unavailable(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, SourceUnavailable)
    # The same sentence the agent gives for this source's outage.
    message = _SOURCE_UNAVAILABLE.get(exc.source)
    return error_response(503, "source_unavailable", message, {"source": exc.source})


async def _operational_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, sqlite3.OperationalError)
    # Retryable only when still locked after the whole busy timeout and the request has
    # changed nothing; anything else is the usual 500. An error Python raised itself has no
    # `sqlite_errorcode`; a request without the record counts as having changed something.
    code = getattr(exc, "sqlite_errorcode", None)
    busy = code is not None and code & 0xFF == sqlite3.SQLITE_BUSY
    if not busy or getattr(request.state, "db_changed", True):
        raise exc
    # Only the class name is logged: exception text may contain user data.
    request_id = getattr(request.state, "request_id", "")
    logger.warning("busy %s request_id=%s", type(exc).__name__, request_id)
    return error_response(503, "database_busy")


async def _validation_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    # Field locations and error types only: the rejected input is never echoed back.
    fields = [
        {"loc": [str(part) for part in error.get("loc", ())], "type": error.get("type", "")}
        for error in exc.errors()
    ]
    return error_response(422, "validation_error", details={"fields": fields})


async def _http_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, HTTPException)
    return error_response(exc.status_code, _HTTP_CODES.get(exc.status_code, "http_error"))


async def _internal_error(_: Request, exc: Exception) -> JSONResponse:
    return error_response(500, "internal_error")


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _api_error)
    app.add_exception_handler(AccessDenied, _access_denied)
    app.add_exception_handler(PublicationError, _publication_error)
    app.add_exception_handler(DraftNotFound, _draft_not_found)
    app.add_exception_handler(SubmissionNotFound, _submission_not_found)
    app.add_exception_handler(FileNotFound, _file_not_found)
    app.add_exception_handler(SourceUnavailable, _source_unavailable)
    app.add_exception_handler(sqlite3.OperationalError, _operational_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(HTTPException, _http_error)
    app.add_exception_handler(Exception, _internal_error)
