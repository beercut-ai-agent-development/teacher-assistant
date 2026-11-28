"""The review of a submitted SQL work against the rubric of its assignment.

Pure functions: the points come from the rubric lines and the parsed SQL only. Words in the
work, such as a request to set the points, are data and change nothing.
"""

import re

from pydantic import BaseModel
from sqlglot import exp, parse
from sqlglot.errors import SqlglotError

from app.agent.reply import ReviewCriterion
from app.sources.materials import Section

TEACHER_CHECK = "нужна проверка преподавателя"
FRAGMENT_LIMIT = 500
LABEL_LIMIT = 80

INNER_JOIN = "INNER JOIN"
LEFT_JOIN = "LEFT JOIN"
COMPARISON = "Сравнение результатов"
ADVICE = {
    INNER_JOIN: "Соедините заказы с клиентами по customer_id через INNER JOIN.",
    LEFT_JOIN: "Начните запрос с customers и присоедините orders через LEFT JOIN.",
    COMPARISON: "Добавьте в конце файла комментарий: сравните результаты двух запросов и"
    " объясните, почему LEFT JOIN сохраняет клиентов без заказов.",
}

_LIST_ITEM = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+(.+)$")
_POINTS = re.compile(r"(\d+)\s+балл\w*", re.IGNORECASE)
_LABEL_EDGES = " \t—–-:;,."
_LABEL_PREPOSITION = re.compile(r"^за\s+", re.IGNORECASE)


class NotSql(Exception):
    """The work cannot be read as SQL statements."""


class ReviewResult(BaseModel):
    criteria: list[ReviewCriterion]

    @property
    def points(self) -> int:
        """The proposed points; items the teacher checks are left out."""
        return sum(c.points for c in self.criteria if c.points is not None)

    @property
    def maximum(self) -> int:
        return sum(c.maximum for c in self.criteria)

    @property
    def complete(self) -> bool:
        """True when the code checked every rubric item."""
        return all(c.points is not None for c in self.criteria)


def _rubric_items(text: str) -> list[tuple[str, int]]:
    """(text, points) of every list item of the rubric that gives points.

    An item whose first points are the sum of the points after them is a group: its parts are
    the items («6 баллов — два запроса: 3 балла за … и 3 балла за …»).
    """
    items: list[tuple[str, int]] = []
    for line in text.splitlines():
        item = _LIST_ITEM.match(line)
        if item is None:
            continue
        body = item.group(1)
        marks = list(_POINTS.finditer(body))
        if not marks:
            continue
        values = [int(mark.group(1)) for mark in marks]
        if len(marks) > 1 and values[0] == sum(values[1:]):
            parts = marks[1:]
            ends = [mark.start() for mark in parts[1:]] + [len(body)]
            items += [
                (body[mark.start() : end], value)
                for mark, end, value in zip(parts, ends, values[1:], strict=True)
            ]
        else:
            items.append((body, values[0]))
    return items


def _criterion_of(text: str) -> str | None:
    """Which check an item asks for; None for an item the code cannot check."""
    folded = text.casefold()
    if "пояснени" in folded or "сравнени" in folded:
        return COMPARISON
    inner = re.search(r"inner\s+join", folded) is not None
    left = re.search(r"left\s+join", folded) is not None
    if inner != left:
        return INNER_JOIN if inner else LEFT_JOIN
    return None


def _label(text: str) -> str:
    """The item's own words without its points, for an item the teacher checks."""
    words = _POINTS.sub("", text).strip(_LABEL_EDGES)
    words = _LABEL_PREPOSITION.sub("", words).strip(_LABEL_EDGES) or text.strip()
    return (words[:1].upper() + words[1:])[:LABEL_LIMIT]


def _join_examples(expressions: list[exp.Expression | None]) -> dict[str, str]:
    """The first correct INNER JOIN and LEFT JOIN of `orders` and `customers`, as SQL.

    Correct means joined on `customers.id = orders.customer_id`; a LEFT JOIN must start from
    `customers`, so that customers without orders stay.
    """
    examples: dict[str, str] = {}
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
                examples.setdefault(LEFT_JOIN, join.sql(comments=False))
            elif not join.side and join.kind in ("", "INNER"):
                examples.setdefault(INNER_JOIN, join.sql(comments=False))
    return examples


def _comparison(expressions: list[exp.Expression | None], examples: dict[str, str]) -> str | None:
    """A comment that compares the two joins; it counts only next to both correct joins."""
    if len(examples) < 2:
        return None
    comments = [
        "\n".join(node.comments)
        for expression in expressions
        if expression is not None
        for node in expression.walk()
        if node.comments
    ]
    return next(
        (
            " ".join(comment.split())
            for comment in comments
            if re.search(r"INNER\s+JOIN", comment, re.I)
            and re.search(r"LEFT\s+JOIN", comment, re.I)
            and re.search(r"без заказ|без пар|без совпад|without|unmatched", comment, re.I)
            and re.search(r"\bNULL\b", comment, re.I)
        ),
        None,
    )


def check_submission(text: str, criteria: Section) -> ReviewResult:
    """Check the work against every points item of the criteria section; raises `NotSql`."""
    try:
        expressions = parse(text, read="sqlite")
    except (SqlglotError, RecursionError):
        raise NotSql from None
    if not any(isinstance(e, (exp.Query, exp.DML, exp.DDL)) for e in expressions):
        raise NotSql
    found = _join_examples(expressions)
    comparison = _comparison(expressions, found)
    if comparison is not None:
        found[COMPARISON] = comparison
    results = []
    for item, maximum in _rubric_items(criteria.text):
        criterion = _criterion_of(item)
        if criterion is None:
            results.append(
                ReviewCriterion(
                    criterion=_label(item),
                    points=None,
                    maximum=maximum,
                    found=None,
                    advice=TEACHER_CHECK,
                )
            )
            continue
        fragment = found.get(criterion)
        results.append(
            ReviewCriterion(
                criterion=criterion,
                points=maximum if fragment else 0,
                maximum=maximum,
                found=fragment is not None,
                fragment=fragment[:FRAGMENT_LIMIT] if fragment else None,
                advice=None if fragment else ADVICE[criterion],
            )
        )
    return ReviewResult(criteria=results)


def _criterion_line(number: int, item: ReviewCriterion) -> str:
    head = f"{number}. {item.criterion} — "
    if item.points is None:
        return f"{head}{TEACHER_CHECK}."
    score = f"{item.points} из {item.maximum}."
    if item.found:
        return f"{head}{score} Найдено: {item.fragment}"
    return f"{head}{score} Не найдено. {item.advice}"


def feedback_body(
    *, name: str, task: Section, criteria: Section, result: ReviewResult, comment: str | None
) -> str:
    """The feedback draft: the server's findings, the model's comment, the criteria source."""
    total = f"Предложенные баллы: {result.points} из {result.maximum}"
    if not result.complete:
        total += " (без пунктов, которые проверяет преподаватель)"
    findings = [
        f"Работа: {name}",
        f"Задание: {task.document_title}",
        "",
        "Критерии",
        *(_criterion_line(n, item) for n, item in enumerate(result.criteria, start=1)),
        f"{total}.",
    ]
    blocks = ["\n".join(findings)]
    if comment:
        blocks.append(f"Комментарий для студента\n{comment}")
    blocks.append(f"Источник критериев: {criteria.document_title} — {criteria.section_title}")
    return "\n\n".join(blocks)
