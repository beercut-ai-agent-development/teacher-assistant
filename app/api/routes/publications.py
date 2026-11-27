"""Publication: preview, confirm and cancel (each audited), the journal and the audit log."""

from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Query

from app.access import AccessDenied
from app.agent.deps import AgentDeps
from app.api.deps import Deps, RequestId, TeacherId
from app.api.schemas import AuditResponse, PublicationsResponse
from app.audit import AuditStatus
from app.drafts import DraftNotFound
from app.publication import ConfirmResult, PublicationError, PublicationPreview

router = APIRouter()


def _audited[T](
    deps: AgentDeps,
    *,
    tool: str,
    teacher_id: str,
    request_id: str,
    action: Callable[[], T],
    ok_detail: Callable[[T], str | None] = lambda _: None,
) -> T:
    """Run a publication action and record its outcome; errors are re-raised after recording."""
    status: AuditStatus
    try:
        result = action()
    except PublicationError as exc:
        status, detail_code, error = "rejected", exc.code, exc
    except AccessDenied as exc:
        status, detail_code, error = "denied", exc.code, exc
    except DraftNotFound as exc:
        status, detail_code, error = "rejected", "draft_not_found", exc
    else:
        status, detail_code, error = "ok", ok_detail(result), None
    deps.audit.record(
        request_id=request_id,
        trace_id=request_id,
        teacher_id=teacher_id,
        tool=tool,
        status=status,
        detail_code=detail_code,
    )
    if error is not None:
        raise error
    return result


@router.post("/drafts/{draft_id}/preview")
def prepare_preview(
    draft_id: str, deps: Deps, teacher_id: TeacherId, request_id: RequestId
) -> PublicationPreview:
    return _audited(
        deps,
        tool="prepare_publication",
        teacher_id=teacher_id,
        request_id=request_id,
        action=lambda: deps.publication.prepare(draft_id=draft_id, teacher_id=teacher_id),
    )


@router.get("/previews/{preview_id}")
def get_preview(preview_id: str, deps: Deps, teacher_id: TeacherId) -> PublicationPreview:
    return deps.publication.get_preview(preview_id=preview_id, teacher_id=teacher_id)


@router.post("/previews/{preview_id}/confirm")
def confirm_preview(
    preview_id: str, deps: Deps, teacher_id: TeacherId, request_id: RequestId
) -> ConfirmResult:
    return _audited(
        deps,
        tool="confirm_publication",
        teacher_id=teacher_id,
        request_id=request_id,
        action=lambda: deps.publication.confirm(preview_id=preview_id, teacher_id=teacher_id),
        ok_detail=lambda result: None if result.created else "already_published",
    )


@router.post("/previews/{preview_id}/cancel")
def cancel_preview(
    preview_id: str, deps: Deps, teacher_id: TeacherId, request_id: RequestId
) -> PublicationPreview:
    return _audited(
        deps,
        tool="cancel_publication",
        teacher_id=teacher_id,
        request_id=request_id,
        action=lambda: deps.publication.cancel(preview_id=preview_id, teacher_id=teacher_id),
    )


@router.get("/publications")
def list_publications(
    deps: Deps, teacher_id: TeacherId, course_id: str | None = None
) -> PublicationsResponse:
    publications = deps.publication.list_publications(teacher_id=teacher_id, course_id=course_id)
    return PublicationsResponse(publications=publications, total=len(publications))


@router.get("/audit")
def list_audit(
    deps: Deps, teacher_id: TeacherId, limit: Annotated[int, Query(ge=1, le=500)] = 100
) -> AuditResponse:
    return AuditResponse(records=deps.audit.list(limit))
