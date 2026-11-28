"""Demo controls: reset the data set, simulate source outages and the conflicting requirement."""

from fastapi import APIRouter

from app.agent.deps import AgentDeps
from app.api.deps import Deps, TeacherId
from app.api.schemas import Flags, FlagsRequest, FlagsResponse, StatusResponse
from app.demo.flags import get_demo_flag, set_demo_flag
from app.demo.seed import pdf_conflict_enabled, reset_demo, set_pdf_conflict

router = APIRouter()


def _flags(deps: AgentDeps) -> FlagsResponse:
    return FlagsResponse(
        flags=Flags(
            schedule_down=get_demo_flag(deps.conn, "schedule_down"),
            materials_down=get_demo_flag(deps.conn, "materials_down"),
            pdf_conflict=pdf_conflict_enabled(deps.conn),
        )
    )


@router.post("/demo/reset")
def demo_reset(deps: Deps, teacher_id: TeacherId) -> StatusResponse:
    # reset_demo wipes every table in one committed transaction, sessions included.
    reset_demo(deps.conn, deps.clock)
    return StatusResponse(status="ok")


@router.get("/demo/flags")
def get_flags(deps: Deps, teacher_id: TeacherId) -> FlagsResponse:
    return _flags(deps)


@router.post("/demo/flags")
def demo_flags(body: FlagsRequest, deps: Deps, teacher_id: TeacherId) -> FlagsResponse:
    for key in body.model_fields_set:
        value = getattr(body, key)
        if value is None:
            continue
        # The conflict is a document in the materials, not a stored switch.
        if key == "pdf_conflict":
            set_pdf_conflict(deps.conn, deps.clock, value)
        else:
            set_demo_flag(deps.conn, key, value)
    return _flags(deps)
