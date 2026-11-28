"""Files generated for the teacher: list and download."""

from urllib.parse import quote

from fastapi import APIRouter, Response

from app.api.deps import Deps, TeacherId
from app.api.schemas import FilesResponse

router = APIRouter()

CONTENT_TYPES = {
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}
DEFAULT_CONTENT_TYPE = "application/octet-stream"


def content_disposition(name: str) -> str:
    """`attachment` with an ASCII fallback name and the exact UTF-8 name (RFC 6266)."""
    fallback = "".join(char if " " <= char <= "~" and char not in '"\\' else "_" for char in name)
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(name, safe='')}"


@router.get("/files")
def list_files(deps: Deps, teacher_id: TeacherId) -> FilesResponse:
    return FilesResponse(files=deps.files.list(teacher_id=teacher_id))


@router.get("/files/{file_id}")
def download_file(file_id: str, deps: Deps, teacher_id: TeacherId) -> Response:
    stored = deps.files.get(file_id=file_id, teacher_id=teacher_id)
    return Response(
        content=stored.content,
        media_type=CONTENT_TYPES.get(stored.kind, DEFAULT_CONTENT_TYPE),
        headers={"Content-Disposition": content_disposition(stored.name)},
    )
