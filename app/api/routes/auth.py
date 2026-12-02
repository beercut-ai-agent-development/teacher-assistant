"""Demo login and the current teacher."""

import secrets
import sqlite3

from fastapi import APIRouter, Request

from app.api.deps import Conn, Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import CourseInfo, LoginRequest, LoginResponse, MeResponse, TeacherInfo
from app.clock import real_now
from app.db.connection import write_transaction

router = APIRouter()


def _profile(conn: sqlite3.Connection, teacher_id: str) -> MeResponse | None:
    teacher = conn.execute("SELECT id, name FROM teachers WHERE id = ?", (teacher_id,)).fetchone()
    if teacher is None:
        return None
    rows = conn.execute(
        "SELECT c.id, c.title, tc.can_publish FROM teacher_courses AS tc"
        " JOIN courses AS c ON c.id = tc.course_id WHERE tc.teacher_id = ? ORDER BY c.id",
        (teacher_id,),
    ).fetchall()
    courses = []
    for row in rows:
        groups = conn.execute(
            "SELECT group_id FROM course_groups WHERE course_id = ? ORDER BY group_id",
            (row["id"],),
        ).fetchall()
        courses.append(
            CourseInfo(
                id=row["id"],
                title=row["title"],
                can_publish=bool(row["can_publish"]),
                groups=[g["group_id"] for g in groups],
            )
        )
    return MeResponse(teacher=TeacherInfo(**dict(teacher)), courses=courses)


@router.post("/auth/demo-login")
def demo_login(body: LoginRequest, request: Request, deps: Deps) -> LoginResponse:
    expected = request.app.state.settings.demo_access_code
    if expected is not None and not secrets.compare_digest(
        (body.access_code or "").encode("utf-8"), expected.get_secret_value().encode("utf-8")
    ):
        raise ApiError(401, "invalid_credentials")
    profile = _profile(deps.conn, body.teacher_id)
    if profile is None:
        raise ApiError(401, "invalid_credentials")
    token = secrets.token_urlsafe(32)
    with write_transaction(deps.conn):
        deps.conn.execute(
            "INSERT INTO sessions (token, teacher_id, created_at) VALUES (?, ?, ?)",
            (token, body.teacher_id, real_now().isoformat()),
        )
    return LoginResponse(token=token, teacher=profile.teacher, courses=profile.courses)


@router.get("/me")
def me(conn: Conn, teacher_id: TeacherId) -> MeResponse:
    profile = _profile(conn, teacher_id)
    if profile is None:  # the session outlived its teacher
        raise ApiError(401, "unauthorized")
    return profile
