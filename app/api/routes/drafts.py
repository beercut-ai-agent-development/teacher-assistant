"""Drafts: list, read and edit (every content change creates a new version)."""

from typing import Any

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import DraftPatch, DraftsResponse
from app.drafts import Draft, DraftKind

router = APIRouter()


@router.get("/drafts")
def list_drafts(deps: Deps, teacher_id: TeacherId, kind: DraftKind | None = None) -> DraftsResponse:
    return DraftsResponse(drafts=deps.drafts.list(teacher_id=teacher_id, kind=kind))


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: str, deps: Deps, teacher_id: TeacherId) -> Draft:
    return deps.drafts.get(draft_id=draft_id, teacher_id=teacher_id)


@router.patch("/drafts/{draft_id}")
def patch_draft(draft_id: str, body: DraftPatch, deps: Deps, teacher_id: TeacherId) -> Draft:
    # Only the fields present in the request are passed on; an omitted one stays unchanged.
    changes: dict[str, Any] = {name: getattr(body, name) for name in body.model_fields_set}
    try:
        return deps.drafts.update(draft_id=draft_id, teacher_id=teacher_id, **changes)
    except ValueError:
        # DraftService rejects a group outside the draft's course with an English message,
        # which is never passed through to the client.
        if "group_id" not in changes:
            raise
        raise ApiError(
            422,
            "validation_error",
            "Группа не относится к курсу черновика.",
            {"field": "group_id"},
        ) from None
