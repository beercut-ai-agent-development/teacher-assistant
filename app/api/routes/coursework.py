import secrets
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from starlette.datastructures import UploadFile

from app.access import AccessService
from app.agent.coursework import (
    CourseworkError,
    export_presentation,
    require_course,
    review_submission,
)
from app.agent.presentation_plan import build_presentation_plan
from app.db.connection import connect
from app.drafts import Draft, DraftKind, DraftNotFound, DraftService
from app.export.pptx import PresentationPlan, TemplateName
from app.ids import new_id
from app.sources.materials import MaterialsStore

router = APIRouter(prefix="/api")
MAX_SQL_BYTES = 64 * 1024
SOURCE_SESSION_COOKIE = "coursework_source_session"
PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
bearer = HTTPBearer(auto_error=False)


def database(request: Request) -> Iterator[sqlite3.Connection]:
    with closing(connect(request.app.state.settings.db_path)) as conn:
        yield conn


Db = Annotated[sqlite3.Connection, Depends(database)]


def current_teacher(
    conn: Db, auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
) -> str:
    return teacher_for_token(conn, auth.credentials if auth else None)


def teacher_for_token(conn: sqlite3.Connection, token: str | None) -> str:
    row = conn.execute("SELECT teacher_id FROM sessions WHERE token = ?", (token,)).fetchone()
    if row is None:
        raise CourseworkError(401, "unauthorized", "Войди как преподаватель.")
    return row["teacher_id"]


Teacher = Annotated[str, Depends(current_teacher)]


class Login(BaseModel):
    teacher_id: str
    access_code: str | None = None


class ReviewArguments(BaseModel):
    submission_id: str
    assignment_anchor: str | None = None
    criteria_anchor: str | None = None


class ExportArguments(BaseModel):
    course_id: str
    plan: PresentationPlan
    template: TemplateName = "sage"


class SubmissionInput(BaseModel):
    course_id: str = Field(min_length=1)
    text: str


@router.post("/auth/demo-login")
def demo_login(args: Login, conn: Db, request: Request, response: Response) -> dict:
    code = request.app.state.settings.demo_access_code
    valid = code is None or secrets.compare_digest(
        (args.access_code or "").encode(), code.get_secret_value().encode()
    )
    row = conn.execute("SELECT * FROM teachers WHERE id = ?", (args.teacher_id,)).fetchone()
    if not valid or row is None:
        raise CourseworkError(401, "invalid_credentials", "Не удалось войти.")
    courses = []
    for course in conn.execute(
        """SELECT c.id, c.title, t.can_publish FROM courses c
           JOIN teacher_courses t ON t.course_id = c.id WHERE t.teacher_id = ?""",
        (args.teacher_id,),
    ):
        groups = conn.execute(
            "SELECT group_id FROM course_groups WHERE course_id = ?", (course["id"],)
        )
        courses.append(
            {
                **dict(course),
                "can_publish": bool(course["can_publish"]),
                "groups": [group["group_id"] for group in groups],
            }
        )
    token = secrets.token_urlsafe(32)
    with conn:
        conn.execute(
            "INSERT INTO sessions VALUES (?, ?, ?)",
            (
                token,
                args.teacher_id,
                request.app.state.clock.now().isoformat(),
            ),
        )
    response.set_cookie(
        SOURCE_SESSION_COOKIE,
        token,
        path="/api/sources",
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="lax",
    )
    return {"token": token, "teacher": dict(row), "courses": courses}


async def submission_input(request: Request) -> SubmissionInput:
    limit = MAX_SQL_BYTES * 6 + 16 * 1024
    collected = bytearray()
    async for chunk in request.stream():
        if len(collected) + len(chunk) > limit:
            raise CourseworkError(413, "submission_too_large", "Файл превышает лимит 64 КиБ.")
        collected.extend(chunk)

    content_type = request.headers.get("content-type", "").split(";", 1)[0].lower()
    try:
        if content_type == "application/json":
            return SubmissionInput.model_validate_json(collected)
        if content_type == "multipart/form-data":

            async def receive() -> dict:
                return {"type": "http.request", "body": bytes(collected), "more_body": False}

            buffered = Request(request.scope, receive)
            async with buffered.form(max_files=1, max_fields=2) as form:
                course_id, upload, text = form.get("course_id"), form.get("file"), form.get("text")
                if isinstance(upload, UploadFile) and text is None:
                    if not (upload.filename or "").lower().endswith(".sql"):
                        raise CourseworkError(415, "invalid_file_type", "Загрузи файл .sql.")
                    raw = await upload.read(MAX_SQL_BYTES + 1)
                    if len(raw) > MAX_SQL_BYTES:
                        raise CourseworkError(
                            413, "submission_too_large", "Файл превышает лимит 64 КиБ."
                        )
                    text = raw.decode("utf-8-sig")
                elif upload is not None:
                    raise ValueError
                return SubmissionInput(course_id=course_id, text=text)
    except ValueError:
        raise CourseworkError(
            422, "invalid_submission", "Укажи курс и передай текст или файл .sql в UTF-8."
        ) from None
    raise CourseworkError(415, "invalid_content_type", "Передай JSON или файл .sql.")


@router.post(
    "/submissions",
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": SubmissionInput.model_json_schema()},
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["course_id", "file"],
                        "properties": {
                            "course_id": {"type": "string"},
                            "file": {"type": "string", "format": "binary"},
                        },
                    },
                },
            },
        },
    },
)
def create_submission(
    args: Annotated[SubmissionInput, Depends(submission_input)], conn: Db, teacher: Teacher
) -> dict:
    require_course(conn, teacher, args.course_id)
    if len(args.text.encode()) > MAX_SQL_BYTES:
        raise CourseworkError(413, "submission_too_large", "Текст превышает лимит 64 КиБ.")
    if not args.text.strip() or "\x00" in args.text:
        raise CourseworkError(422, "invalid_submission", "Передай непустой текст SQL.")
    submission_id = new_id("submission")
    with conn:
        conn.execute(
            "INSERT INTO submissions VALUES (?, ?, ?, ?)",
            (
                submission_id,
                teacher,
                args.course_id,
                args.text,
            ),
        )
    return {"submission_id": submission_id, "course_id": args.course_id}


@router.post("/tools/review_submission", status_code=201)
def review(args: ReviewArguments, conn: Db, teacher: Teacher, request: Request) -> dict:
    return review_submission(
        conn,
        teacher,
        args.submission_id,
        args.assignment_anchor,
        args.criteria_anchor,
        request.app.state.clock,
    )


@router.post("/tools/export_presentation", status_code=201)
def export(args: ExportArguments, conn: Db, teacher: Teacher, request: Request) -> dict:
    return export_presentation(
        conn, teacher, args.course_id, args.plan, str(request.base_url).rstrip("/"), args.template
    )


@router.get("/files/{file_id}")
def download(file_id: str, conn: Db, teacher: Teacher) -> Response:
    row = conn.execute(
        "SELECT * FROM exported_files WHERE id = ? AND teacher_id = ?", (file_id, teacher)
    ).fetchone()
    if row is None:
        raise CourseworkError(404, "file_not_found", "Файл не найден.")
    require_course(conn, teacher, row["course_id"])
    return Response(
        row["content"],
        media_type=PPTX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="lesson.pptx"'},
    )


@router.get("/sources")
def source(
    anchor: str,
    conn: Db,
    request: Request,
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> dict:
    token = auth.credentials if auth else request.cookies.get(SOURCE_SESSION_COOKIE)
    teacher = teacher_for_token(conn, token)
    section = MaterialsStore(conn, request.app.state.clock).get_section(anchor)
    if section is None:
        raise CourseworkError(404, "source_not_found", "Раздел не найден.")
    require_course(conn, teacher, section.course_id)
    return section.model_dump()


def feedback_payload(draft: Draft) -> dict:
    return {
        "id": draft.id,
        "kind": draft.kind,
        "course_id": draft.course_id,
        "version": draft.current.version,
        "title": draft.current.title,
        "body": draft.current.body,
        "sources": [ref.anchor for ref in draft.current.sources],
    }


def get_feedback_draft(
    draft_id: str, conn: sqlite3.Connection, teacher: str, request: Request
) -> tuple[DraftService, Draft]:
    service = DraftService(conn, request.app.state.clock, AccessService(conn))
    try:
        draft = service.get(draft_id=draft_id, teacher_id=teacher)
    except DraftNotFound as exc:
        raise CourseworkError(404, "draft_not_found", "Черновик не найден.") from exc
    if draft.kind != DraftKind.FEEDBACK:
        raise CourseworkError(404, "draft_not_found", "Черновик не найден.")
    require_course(conn, teacher, draft.course_id)
    return service, draft


class FeedbackEdit(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    body: str | None = Field(default=None, min_length=1, max_length=8000)


@router.get("/drafts/{draft_id}")
def get_feedback(draft_id: str, conn: Db, teacher: Teacher, request: Request) -> dict:
    _, draft = get_feedback_draft(draft_id, conn, teacher, request)
    return feedback_payload(draft)


@router.patch("/drafts/{draft_id}")
def edit_feedback(
    draft_id: str, args: FeedbackEdit, conn: Db, teacher: Teacher, request: Request
) -> dict:
    service, _ = get_feedback_draft(draft_id, conn, teacher, request)
    try:
        updated = service.update(
            draft_id=draft_id, teacher_id=teacher, title=args.title, body=args.body
        )
    except DraftNotFound as exc:
        raise CourseworkError(404, "draft_not_found", "Черновик не найден.") from exc
    return feedback_payload(updated)


class CourseworkChat(BaseModel):
    template: TemplateName = "sage"
    text: str = Field(min_length=1, max_length=4000)
    course_id: str | None = None
    submission_id: str | None = None
    assignment_anchor: str | None = None
    criteria_anchor: str | None = None


@router.post("/chat")
def coursework_chat(args: CourseworkChat, conn: Db, teacher: Teacher, request: Request) -> dict:
    if args.submission_id:
        try:
            feedback = review_submission(
                conn,
                teacher,
                args.submission_id,
                args.assignment_anchor,
                args.criteria_anchor,
                request.app.state.clock,
            )
        except CourseworkError as exc:
            if exc.code not in {"assignment_required", "criteria_required"}:
                raise
            return {"text": str(exc), "sources": [], "trace": []}
        return {
            "text": feedback["body"],
            "draft": feedback,
            "sources": feedback["sources"],
            "trace": [{"tool": "review_submission", "status": "ok"}],
        }

    text = args.text.lower()
    if args.course_id == "db" and any(word in text for word in ("сдавать", "формат сдачи")):
        require_course(conn, teacher, args.course_id)
        store = MaterialsStore(conn, request.app.state.clock)
        standard = store.get_section("db/praktika-4#format-sdachi")
        alternate = store.get_section(
            "db/praktika-4-format-pdf#dopolnenie-k-praktike-4-format-sdachi"
        )
        if standard and alternate:
            return {
                "text": "Практика 4 требует SQL-файл, а дополнение требует PDF. "
                "Какой формат считать действующим?",
                "sources": [standard.anchor, alternate.anchor],
                "trace": [{"tool": "search_course", "status": "conflict"}],
            }
        if standard:
            return {
                "text": standard.text,
                "sources": [standard.anchor],
                "trace": [{"tool": "search_course", "status": "ok"}],
            }

    if not any(word in text for word in ("слайд", "презентац", "pptx")):
        return {"text": "Попроси презентацию или приложи SQL-работу.", "trace": [], "sources": []}
    if not args.course_id:
        return {"text": "Для какого курса подготовить слайды?", "trace": [], "sources": []}
    plan = build_presentation_plan(
        conn, teacher, args.course_id, args.text, request.app.state.settings
    )
    file = export_presentation(
        conn, teacher, args.course_id, plan, str(request.base_url).rstrip("/"), args.template
    )
    return {
        "text": "Презентация готова.",
        "file": file,
        "sources": plan.source_anchors,
        "trace": [{"tool": "export_presentation", "status": "ok"}],
    }
