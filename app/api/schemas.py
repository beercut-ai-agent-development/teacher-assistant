"""Request and response bodies of the HTTP API that are not domain models."""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.agent.conversations import ConversationInfo, StoredMessage
from app.audit import AuditRecord
from app.clock import parse_local_datetime
from app.drafts import Draft, DraftVersion
from app.files import StoredFile
from app.publication import Publication
from app.sources.materials import DocumentInfo
from app.sources.schedule import Lesson
from app.submissions import SubmissionInfo


class LoginRequest(BaseModel):
    teacher_id: str
    access_code: str | None = None


class TeacherInfo(BaseModel):
    id: str
    name: str


class CourseInfo(BaseModel):
    id: str
    title: str
    can_publish: bool
    groups: list[str]


class MeResponse(BaseModel):
    teacher: TeacherInfo
    courses: list[CourseInfo]


class LoginResponse(MeResponse):
    token: str


class ChatRequest(BaseModel):
    conversation_id: str | None = None
    text: Annotated[str, Field(min_length=1, max_length=4000)]
    course_id: str | None = None
    presentation_template: Literal["sage", "midnight"] = "sage"
    submission_id: str | None = None  # a work uploaded through POST /api/submissions to review


class LessonsResponse(BaseModel):
    lessons: list[Lesson]


class DocumentsResponse(BaseModel):
    documents: list[DocumentInfo]


class DocumentContent(BaseModel):
    course_id: str
    slug: str
    title: str
    kind: str
    markdown: str


class DocumentPut(BaseModel):
    markdown: str
    title: Annotated[str, Field(min_length=1)] | None = None
    kind: Annotated[str, Field(min_length=1)] | None = None


class AnchorsResponse(BaseModel):
    anchors: list[str]


class DraftsResponse(BaseModel):
    drafts: list[Draft]


class DraftVersionsResponse(BaseModel):
    versions: list[DraftVersion]


class DraftPatch(BaseModel):
    """An omitted field is left unchanged; `group_id` and `deadline` are cleared by `null`."""

    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, Field(min_length=1)] | None = None
    body: Annotated[str, Field(min_length=1)] | None = None
    group_id: str | None = None
    deadline: datetime | None = None

    @field_validator("deadline", mode="before")
    @classmethod
    def _parse_deadline(cls, value: Any) -> Any:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("deadline must be a string")
        return parse_local_datetime(value)

    @model_validator(mode="after")
    def _title_and_body_are_not_nullable(self) -> "DraftPatch":
        for name in ("title", "body"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class PublicationsResponse(BaseModel):
    publications: list[Publication]
    total: int


class AuditResponse(BaseModel):
    records: list[AuditRecord]


class StatusResponse(BaseModel):
    status: str


class FlagsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schedule_down: bool | None = None
    materials_down: bool | None = None
    pdf_conflict: bool | None = None


class Flags(BaseModel):
    schedule_down: bool
    materials_down: bool
    pdf_conflict: bool


class FlagsResponse(BaseModel):
    flags: Flags


class ConversationsResponse(BaseModel):
    conversations: list[ConversationInfo]


class MessagesResponse(BaseModel):
    messages: list[StoredMessage]


class ModelUsageResponse(BaseModel):
    configured: bool
    offline: bool
    used: int | float | None
    remaining: int | float | None
    tokens: int | float | None
    remaining_tokens: int | float | None


class SubmissionJson(BaseModel):
    # Empty or long names are normalised by the route, the same way as an uploaded file's name.
    name: str | None = None
    text: str


class SubmissionsResponse(BaseModel):
    submissions: list[SubmissionInfo]


class FilesResponse(BaseModel):
    files: list[StoredFile]
