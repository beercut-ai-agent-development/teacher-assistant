"""Course materials: list, read, create or replace, and the source viewer.

While the demo outage switch is on, every route answers 503 `source_unavailable`, as the
agent's search does; the stand's own routes (`/api/demo/*`) still change the materials.
"""

import re

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import AnchorsResponse, DocumentContent, DocumentPut, DocumentsResponse
from app.sources.materials import Section

router = APIRouter()

DEFAULT_KIND = "note"
_SLUG_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")


def _require_slug(slug: str) -> None:
    if not _SLUG_RE.fullmatch(slug):
        raise ApiError(
            422,
            "validation_error",
            "Адрес документа: латинские строчные буквы, цифры и дефис, до 64 знаков.",
            {"field": "slug"},
        )


@router.get("/materials")
def list_materials(deps: Deps, teacher_id: TeacherId) -> DocumentsResponse:
    deps.materials.require_available()
    course_ids = deps.access.accessible_course_ids(teacher_id)
    return DocumentsResponse(documents=deps.materials.list_documents(course_ids))


@router.get("/materials/{course_id}/{slug}")
def read_material(course_id: str, slug: str, deps: Deps, teacher_id: TeacherId) -> DocumentContent:
    _require_slug(slug)
    deps.access.require_course(teacher_id, course_id)
    deps.materials.require_available()
    document = deps.materials.get_document(course_id, slug)
    if document is None:
        raise ApiError(404, "document_not_found")
    return DocumentContent(**document.model_dump())


@router.put("/materials/{course_id}/{slug}")
def put_material(
    course_id: str, slug: str, body: DocumentPut, deps: Deps, teacher_id: TeacherId
) -> AnchorsResponse:
    _require_slug(slug)
    deps.access.require_course(teacher_id, course_id)
    deps.materials.require_available()
    existing = deps.materials.get_document(course_id, slug)
    if existing is None and body.title is None:
        raise ApiError(
            422,
            "validation_error",
            "Для нового документа нужно указать название.",
            {"field": "title"},
        )
    title = body.title or existing.title
    kind = body.kind or (existing.kind if existing is not None else DEFAULT_KIND)
    anchors = deps.materials.put_document(
        course_id=course_id, slug=slug, title=title, kind=kind, markdown=body.markdown
    )
    return AnchorsResponse(anchors=anchors)


@router.get("/sources")
def get_source(anchor: str, deps: Deps, teacher_id: TeacherId) -> Section:
    # Check access by the anchor's course first, so a foreign anchor never reveals existence.
    deps.access.require_course(teacher_id, anchor.split("/", 1)[0])
    section = deps.materials.get_section(anchor)
    if section is None:
        raise ApiError(404, "source_not_found")
    return section
