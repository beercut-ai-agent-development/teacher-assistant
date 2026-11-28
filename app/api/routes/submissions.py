"""Student works uploaded by the teacher: JSON text or a multipart file on the same path."""

import json
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from starlette.datastructures import UploadFile

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import SubmissionJson, SubmissionsResponse
from app.submissions import Submission, SubmissionInfo

router = APIRouter()

MAX_SUBMISSION_BYTES = 64 * 1024
DEFAULT_NAME = "submission.sql"
MAX_NAME_LENGTH = 200
_BOM = b"\xef\xbb\xbf"


@dataclass
class _Upload:
    name: str | None
    data: bytes


def _missing(field: str) -> RequestValidationError:
    return RequestValidationError([{"loc": ("body", field), "type": "missing"}])


async def _read_json(request: Request) -> _Upload:
    try:
        payload = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        raise RequestValidationError([{"loc": ("body",), "type": "json_invalid"}]) from None
    try:
        body = SubmissionJson.model_validate(payload)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from None
    # The size limit applies to the UTF-8 bytes of the text, as for an uploaded file.
    return _Upload(name=body.name, data=body.text.encode("utf-8", errors="surrogatepass"))


async def _read_multipart(request: Request) -> _Upload:
    form = await request.form(max_files=1)
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise _missing("file")
        # One byte over the limit is enough to reject; the rest is never read.
        data = await upload.read(MAX_SUBMISSION_BYTES + 1)
        name = form.get("name")
        return _Upload(name=name if isinstance(name, str) else upload.filename, data=data)
    finally:
        await form.close()


async def read_upload(request: Request) -> _Upload:
    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type == "application/json":
        return await _read_json(request)
    if media_type == "multipart/form-data":
        return await _read_multipart(request)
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
    cleaned = (name or "").strip()[:MAX_NAME_LENGTH]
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
