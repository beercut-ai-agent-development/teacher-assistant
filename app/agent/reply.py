"""The reply of one agent turn, its trace, and the turn texts the server writes."""

import logging
from typing import Literal

from pydantic import BaseModel

from app.publication import Publication, PublicationPreview
from app.sources.materials import SourceRef

logger = logging.getLogger("app.agent")

NOT_CONFIGURED_TEXT = "Модель не настроена: задайте ключ GIGACHAT_API_KEY в окружении сервера."
TIME_LIMIT_TEXT = (
    "Запрос занял слишком много времени и остановлен. "
    "Сохранённые черновики на месте, повторите запрос."
)


class TraceStep(BaseModel):
    tool: str
    status: str
    detail_code: str | None = None
    sources: list[SourceRef] = []


class ReplyDraft(BaseModel):
    """A draft the turn saved or changed, at the version the turn left it."""

    id: str
    kind: str
    title: str
    version: int


class ReplyFile(BaseModel):
    """A file the turn generated; `url` downloads it."""

    id: str
    name: str
    kind: str
    size: int
    url: str


class ReviewCriterion(BaseModel):
    """One rubric item: `points` and `found` are None for an item the teacher checks."""

    criterion: str
    points: int | None
    maximum: int
    found: bool | None
    fragment: str | None = None
    advice: str | None = None


class ReviewReply(BaseModel):
    """The review a turn saved; `points` leaves out the items the teacher checks."""

    draft_id: str
    submission_id: str
    points: int
    maximum: int
    criteria: list[ReviewCriterion]


class AgentReply(BaseModel):
    conversation_id: str
    request_id: str
    trace_id: str
    status: Literal["ok", "llm_unavailable", "time_limit"] = "ok"
    text: str
    trace: list[TraceStep] = []
    sources: list[SourceRef] = []  # set by the turn's branch, de-duplicated by anchor
    draft_id: str | None = None
    drafts: list[ReplyDraft] = []  # every draft the turn saved or changed, in order
    preview: PublicationPreview | None = None
    publication: Publication | None = None
    offline: bool = False  # a model request of the turn was answered by the offline stand-in
    files: list[ReplyFile] = []  # files the turn generated, such as slides
    review: ReviewReply | None = None  # the review of a submitted work the turn saved


def llm_unavailable_text(code: str) -> str:
    if code == "not_configured":
        return NOT_CONFIGURED_TEXT
    return (
        f"Модель сейчас недоступна ({code}). "
        "Данные и черновики сохранены, повторите запрос чуть позже."
    )


def append_step(reply: AgentReply, step: TraceStep) -> None:
    """Add a step to the trace and log it: identifiers and codes only, never texts."""
    reply.trace.append(step)
    logger.info(
        "tool request_id=%s tool=%s status=%s detail=%s",
        reply.request_id,
        step.tool,
        step.status,
        step.detail_code,
    )


def add_draft(reply: AgentReply, draft: ReplyDraft) -> None:
    """Name a draft the turn saved or changed; one touched again keeps its place."""
    for index, named in enumerate(reply.drafts):
        if named.id == draft.id:
            reply.drafts[index] = draft
            return
    reply.drafts.append(draft)
