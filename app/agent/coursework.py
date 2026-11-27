import re
import sqlite3

from sqlglot import exp, parse
from sqlglot.errors import SqlglotError

from app.access import AccessDenied, AccessService
from app.clock import Clock
from app.drafts import DraftKind, DraftService
from app.export.pptx import PresentationPlan, TemplateName, render_presentation
from app.ids import new_id
from app.sources.materials import MaterialsStore


class CourseworkError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        super().__init__(message)


def require_course(conn: sqlite3.Connection, teacher: str, course: str) -> None:
    try:
        AccessService(conn).require_course(teacher, course)
    except AccessDenied as exc:
        raise CourseworkError(403, exc.code, "Нет доступа к курсу.") from exc


def export_presentation(
    conn: sqlite3.Connection,
    teacher: str,
    course: str,
    plan: PresentationPlan,
    origin: str,
    template: TemplateName = "sage",
) -> dict:
    require_course(conn, teacher, course)
    sources = []
    for anchor in dict.fromkeys(plan.source_anchors):
        row = conn.execute(
            """SELECT d.title AS document_title, s.title FROM sections s
               JOIN documents d ON d.course_id = s.course_id AND d.slug = s.document_slug
               WHERE s.course_id = ? AND s.anchor = ?""",
            (course, anchor),
        ).fetchone()
        if row is None:
            raise CourseworkError(422, "unknown_source", "Укажи раздел из материалов курса.")
        sources.append((anchor, f"{row['document_title']} • {row['title']}"))
    content = render_presentation(plan, sources, origin, template)
    file_id = new_id("file")
    with conn:
        conn.execute(
            "INSERT INTO exported_files VALUES (?, ?, ?, ?)",
            (
                file_id,
                teacher,
                course,
                content,
            ),
        )
    return {"file_id": file_id, "download_url": f"/api/files/{file_id}"}


def practice_join_examples(expressions: list[exp.Expression | None]) -> dict[str, str]:
    examples = {}
    for expression in expressions:
        if not isinstance(expression, exp.Select):
            continue
        start = expression.args.get("from_")
        left = start.this if start else None
        if not isinstance(left, exp.Table):
            continue
        for join in expression.args.get("joins", []):
            right = join.this
            if not isinstance(right, exp.Table) or {left.name.lower(), right.name.lower()} != {
                "customers",
                "orders",
            }:
                continue
            key = {
                (
                    table.alias_or_name.lower(),
                    "id" if table.name.lower() == "customers" else "customer_id",
                )
                for table in (left, right)
            }
            condition = join.args.get("on")
            if not isinstance(condition, exp.EQ):
                continue
            columns = (condition.left, condition.right)
            if not all(isinstance(column, exp.Column) for column in columns):
                continue
            if {(column.table.lower(), column.name.lower()) for column in columns} != key:
                continue
            if join.side == "LEFT" and left.name.lower() == "customers":
                examples.setdefault("LEFT JOIN", join.sql(comments=False))
            elif not join.side and join.kind in ("", "INNER"):
                examples.setdefault("INNER JOIN", join.sql(comments=False))
    return examples


def review_submission(
    conn: sqlite3.Connection,
    teacher: str,
    submission_id: str,
    assignment_anchor: str | None,
    criteria_anchor: str | None,
    clock: Clock,
) -> dict:
    submission = conn.execute(
        "SELECT * FROM submissions WHERE id = ? AND teacher_id = ?", (submission_id, teacher)
    ).fetchone()
    if submission is None:
        raise CourseworkError(404, "submission_not_found", "Работа не найдена.")
    course = submission["course_id"]
    require_course(conn, teacher, course)
    store = MaterialsStore(conn, clock)
    assignment = store.get_section(assignment_anchor) if assignment_anchor else None
    criteria = store.get_section(criteria_anchor) if criteria_anchor else None
    if assignment is None or criteria is None:
        raise CourseworkError(
            422, "assignment_required", "Укажи разделы с заданием и критериями проверки."
        )
    if (
        assignment.course_id != course
        or criteria.course_id != course
        or assignment.document_slug != criteria.document_slug
        or assignment.section_title != "Задание"
        or criteria.section_title != "Критерии и шкала"
    ):
        raise CourseworkError(422, "criteria_required", "Укажи критерии выбранного задания.")
    rubric = criteria.text
    maxima = [
        re.search(pattern, rubric, re.IGNORECASE)
        for pattern in (
            r"(\d+)\s+балл\w* за корректный INNER JOIN",
            r"(\d+)\s+балл\w* за корректный LEFT JOIN",
            r"(\d+)\s+балл\w*\s*[—-]\s*пояснение",
        )
    ]
    if not all(maxima):
        raise CourseworkError(
            422, "criteria_required", "Укажи шкалу для INNER JOIN, LEFT JOIN и сравнения."
        )

    try:
        expressions = parse(submission["sql_text"], read="sqlite")
    except (SqlglotError, RecursionError):
        raise CourseworkError(422, "invalid_sql", "Не удалось разобрать SQL-запросы.") from None

    examples = practice_join_examples(expressions)
    comments = [
        "\n".join(node.comments)
        for expression in expressions
        if expression is not None
        for node in expression.walk()
        if node.comments
    ]

    comparison = next(
        (
            comment.strip()
            for comment in comments
            if len(examples) == 2
            and re.search(r"INNER\s+JOIN", comment, re.I)
            and re.search(r"LEFT\s+JOIN", comment, re.I)
            and re.search(r"без заказ|без пар|без совпад|without|unmatched", comment, re.I)
            and re.search(r"\bNULL\b", comment, re.I)
        ),
        None,
    )

    checks = [
        ("INNER JOIN", examples.get("INNER JOIN"), "Соедини заказы с клиентами по customer_id."),
        ("LEFT JOIN", examples.get("LEFT JOIN"), "Начни запрос с customers и присоедини orders."),
        ("Сравнение", comparison, "Объясни, почему LEFT JOIN сохраняет клиентов без заказов."),
    ]
    results = []
    for (label, excerpt, advice), match in zip(checks, maxima, strict=True):
        maximum = int(match.group(1))
        results.append(
            {
                "criterion": label,
                "excerpt": excerpt[:500] if excerpt else None,
                "advice": "Проверь результат на клиентах без заказов." if excerpt else advice,
                "points": maximum if excerpt else 0,
                "maximum": maximum,
            }
        )
    points = sum(result["points"] for result in results)
    maximum = sum(result["maximum"] for result in results)
    title = "Отзыв на работу по SQL JOIN"
    body = "\n".join(
        f"{r['criterion']} ({r['points']}/{r['maximum']}): "
        f"{r['excerpt'] or 'Пропуск'}. {r['advice']}"
        for r in results
    )
    body += f"\nПредложенные баллы: {points}/{maximum}."
    draft = DraftService(conn, clock, AccessService(conn)).create(
        teacher_id=teacher,
        course_id=course,
        kind=DraftKind.FEEDBACK,
        title=title,
        body=body,
        sources=[assignment.ref(), criteria.ref()],
    )
    return {
        "draft_id": draft.id,
        "kind": "feedback",
        "version": draft.current.version,
        "points": points,
        "maximum": maximum,
        "criteria": results,
        "sources": [ref.anchor for ref in draft.current.sources],
        "body": body,
    }
