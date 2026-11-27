"""Demo controls: reset the data set and simulate source outages."""

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.schemas import Flags, FlagsRequest, FlagsResponse, StatusResponse
from app.demo.flags import get_demo_flag, set_demo_flag
from app.demo.seed import reset_demo

router = APIRouter()


@router.post("/demo/reset")
def demo_reset(deps: Deps, teacher_id: TeacherId) -> StatusResponse:
    # reset_demo wipes every table in one committed transaction, sessions included.
    reset_demo(deps.conn, deps.clock)
    return StatusResponse(status="ok")


@router.post("/demo/flags")
def demo_flags(body: FlagsRequest, deps: Deps, teacher_id: TeacherId) -> FlagsResponse:
    for key in body.model_fields_set:
        value = getattr(body, key)
        if value is not None:
            set_demo_flag(deps.conn, key, value)
    return FlagsResponse(
        flags=Flags(
            schedule_down=get_demo_flag(deps.conn, "schedule_down"),
            materials_down=get_demo_flag(deps.conn, "materials_down"),
        )
    )
