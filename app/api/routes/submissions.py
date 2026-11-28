"""Student works uploaded by the teacher: JSON text or a multipart file on the same path."""

import json
import unicodedata
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import SubmissionJson, SubmissionsResponse
from app.submissions import Submission, SubmissionInfo

router = APIRouter()

MAX_SUBMISSION_BYTES = 64 * 1024
# The whole request body: the text plus JSON escaping or multipart overhead.
MAX_BODY_BYTES = 128 * 1024
DEFAULT_NAME = "submission.sql"
MAX_NAME_LENGTH = 200
_BOM = b"\xef\xbb\xbf"


@dataclass
class _Upload:
    name: str | None
    data: bytes


def _missing(field: str) -> RequestValidationError:
    return RequestValidationError([{"loc": ("body", field), "type": "missing"}])


async def _read_capped(request: Request) -> bytes:
    """The request body, refused with 413 as soon as it is known to exceed the cap."""
    declared = request.headers.get("content-length")
    if declared is not None:
        declared = declared.strip()
        # ASCII digits only: `str.isdigit` also accepts «²», which `int` refuses. More than
        # 12 digits is no real length, and a very long one is more than `int` will read.
        if not (declared.isascii() and declared.isdigit()) or len(declared) > 12:
            raise ApiError(
                422,
                "validation_error",
                "Заголовок Content-Length должен быть целым числом.",
                {"field": "content-length"},
            )
        if int(declared) > MAX_BODY_BYTES:
            raise ApiError(413, "submission_too_large")
    body = bytearray()
    # A chunked body without Content-Length is stopped by the running count.
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise ApiError(413, "submission_too_large")
    return bytes(body)


async def _read_json(request: Request, raw: bytes) -> _Upload:
    try:
        payload = json.loads(raw)
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise RequestValidationError([{"loc": ("body",), "type": "json_invalid"}]) from None
    try:
        body = SubmissionJson.model_validate(payload)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from None
    # The size limit applies to the UTF-8 bytes of the text, as for an uploaded file.
    return _Upload(name=body.name, data=body.text.encode("utf-8", errors="surrogatepass"))


async def _single(raw: bytes) -> AsyncIterator[bytes]:
    yield raw


async def _read_multipart(request: Request, raw: bytes) -> _Upload:
    # Parsed from the capped bytes only, never from the live request stream.
    parser = MultiPartParser(request.headers, _single(raw), max_files=1, max_fields=10)
    try:
        form = await parser.parse()
    except MultiPartException:
        raise RequestValidationError([{"loc": ("body",), "type": "multipart_invalid"}]) from None
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise _missing("file")
        data = await upload.read(MAX_SUBMISSION_BYTES + 1)
        name = form.get("name")
        name = name if isinstance(name, str) and name.strip() else upload.filename
        return _Upload(name=name, data=data)
    finally:
        await form.close()


async def read_upload(request: Request) -> _Upload:
    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type == "application/json":
        return await _read_json(request, await _read_capped(request))
    if media_type == "multipart/form-data":
        return await _read_multipart(request, await _read_capped(request))
    raise ApiError(
        422,
        "validation_error",
        "Работу нужно отправить как JSON или как файл (multipart/form-data).",
        {"field": "content-type"},
    )


def _text(data: bytes) -> str:
    if len(data) > MAX_SUBMISSION_BYTES:
        raise ApiError(413, "submission_too_large")
    if data.startswith(_BOM):
        data = data[len(_BOM) :]
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ApiError(422, "submission_not_text") from None
    if "\x00" in text:
        raise ApiError(422, "submission_not_text")
    if not text.strip():
        raise ApiError(422, "validation_error", "Работа пустая.", {"field": "text"})
    return text


def _name(name: str | None) -> str:
    # The name is shown in the title «Отзыв: {name}»: whitespace becomes one space and other
    # control characters are dropped.
    visible = "".join(ch for ch in name or "" if ch.isspace() or unicodedata.category(ch) != "Cc")
    cleaned = " ".join(visible.split())[:MAX_NAME_LENGTH]
    try:
        # JSON may carry a lone surrogate (\ud800), which no UTF-8 column can store.
        cleaned.encode("utf-8")
    except UnicodeEncodeError:
        raise ApiError(
            422, "validation_error", "Имя работы должно быть текстом.", {"field": "name"}
        ) from None
    return cleaned or DEFAULT_NAME


@router.post("/submissions", status_code=201)
def create_submission(
    # The token is checked first, so an anonymous request never gets its body parsed.
    teacher_id: TeacherId,
    deps: Deps,
    upload: Annotated[_Upload, Depends(read_upload)],
) -> SubmissionInfo:
    text = _text(upload.data)
    submission = deps.submissions.create(teacher_id=teacher_id, name=_name(upload.name), text=text)
    return SubmissionInfo(**submission.model_dump(exclude={"text"}))


@router.get("/submissions")
def list_submissions(deps: Deps, teacher_id: TeacherId) -> SubmissionsResponse:
    return SubmissionsResponse(submissions=deps.submissions.list(teacher_id=teacher_id))


@router.get("/submissions/{submission_id}")
def get_submission(submission_id: str, deps: Deps, teacher_id: TeacherId) -> Submission:
    return deps.submissions.get(submission_id=submission_id, teacher_id=teacher_id)
