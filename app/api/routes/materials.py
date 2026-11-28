"""Course materials: list, read, create or replace, and the source viewer.

While the demo outage switch is on, every route answers 503 `source_unavailable`, as the
agent's search does; the stand's own routes (`/api/demo/*`) still change the materials.
"""

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import AnchorsResponse, DocumentContent, DocumentPut, DocumentsResponse
from app.sources.materials import Section

router = APIRouter()

DEFAULT_KIND = "note"


@router.get("/materials")
def list_materials(deps: Deps, teacher_id: TeacherId) -> DocumentsResponse:
    deps.materials.require_available()
    course_ids = deps.access.accessible_course_ids(teacher_id)
    return DocumentsResponse(documents=deps.materials.list_documents(course_ids))


@router.get("/materials/{course_id}/{slug}")
def read_material(course_id: str, slug: str, deps: Deps, teacher_id: TeacherId) -> DocumentContent:
    deps.access.require_course(teacher_id, course_id)
    deps.materials.require_available()
    row = deps.conn.execute(
        "SELECT course_id, slug, title, kind, markdown FROM documents"
        " WHERE course_id = ? AND slug = ?",
        (course_id, slug),
    ).fetchone()
    if row is None:
        raise ApiError(404, "document_not_found")
    return DocumentContent(**dict(row))


@router.put("/materials/{course_id}/{slug}")
def put_material(
    course_id: str, slug: str, body: DocumentPut, deps: Deps, teacher_id: TeacherId
) -> AnchorsResponse:
    deps.access.require_course(teacher_id, course_id)
    deps.materials.require_available()
    existing = deps.conn.execute(
        "SELECT title, kind FROM documents WHERE course_id = ? AND slug = ?", (course_id, slug)
    ).fetchone()
    if existing is None and body.title is None:
        raise ApiError(
            422,
            "validation_error",
            "Для нового документа нужно указать название.",
            {"field": "title"},
        )
    title = body.title or existing["title"]
    kind = body.kind or (existing["kind"] if existing is not None else DEFAULT_KIND)
    with deps.conn:
        anchors = deps.materials.upsert_document(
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
