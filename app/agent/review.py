"""The review of a submitted SQL work against the rubric of its assignment.

Pure functions: the points come from the rubric lines and the parsed SQL only. Words in the
work, such as a request to set the points, are data and change nothing.

Limits of the automatic check:
- The rubric items are the list items of the criteria section that give «N балл…». An item is
  checked when it names INNER JOIN or LEFT JOIN alone, or an explanation (пояснение,
  сравнение); any other item is left to the teacher.
- A join is correct only in a top-level SELECT joining `orders` and `customers` on
  `customers.id = orders.customer_id`, with every column qualified by its table or alias; a
  LEFT JOIN must start from `customers`. Such a join earns the item's maximum.
- A join of the item's kind that the code cannot confirm (other tables, `USING`, unqualified
  columns, an extra condition, a wrong key or direction, a subquery or CTE) is quoted and left
  to the teacher: it earns neither 0 nor the maximum. No join of that kind earns 0. A comma
  join (`FROM orders o, customers c WHERE …`, a CROSS JOIN to the parser) and an explicit
  `CROSS JOIN` are such an unconfirmed INNER JOIN, quoted with their whole SELECT so that the
  condition shows.
- The comparison is a comment naming INNER JOIN, LEFT JOIN, the rows without a pair and NULL.
  It earns its maximum next to two correct joins and is left to the teacher next to joins
  that are only present.
"""

import logging
import re

from pydantic import BaseModel
from sqlglot import exp, parse
from sqlglot.errors import SqlglotError

from app.agent.reply import ReviewCriterion
from app.sources.materials import Section

TEACHER_CHECK = "нужна проверка преподавателя"
UNCONFIRMED = (
    "Найден JOIN, но проверить его автоматически не удалось. Нужна проверка преподавателя."
)
UNCONFIRMED_COMPARISON = (
    "Сравнение найдено, но запросы JOIN проверить автоматически не удалось."
    " Нужна проверка преподавателя."
)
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
_RUBRIC_POINTS = re.compile(r"(\d+)\s+балл\w*", re.IGNORECASE)
_LABEL_EDGES = " \t—–-:;,."
_LABEL_PREPOSITION = re.compile(r"^за\s+", re.IGNORECASE)


def _drop_record(record: logging.LogRecord) -> bool:
    return False


# sqlglot quotes the parsed text in its warnings, and a work is never logged. A filter that is
# always attached, unlike a level switched around the call, cannot race with another thread.
logging.getLogger("sqlglot").addFilter(_drop_record)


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
        marks = list(_RUBRIC_POINTS.finditer(body))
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
    words = _RUBRIC_POINTS.sub("", text).strip(_LABEL_EDGES)
    words = _LABEL_PREPOSITION.sub("", words).strip(_LABEL_EDGES) or text.strip()
    return (words[:1].upper() + words[1:])[:LABEL_LIMIT]


def _join_type(join: exp.Join) -> str | None:
    if join.side == "LEFT":
        return LEFT_JOIN
    if not join.side and join.kind in ("", "INNER"):
        return INNER_JOIN
    return None


def _confirmed(select: exp.Select, join: exp.Join) -> bool:
    """True for a join of `orders` and `customers` on `customers.id = orders.customer_id`.

    Every column must name its table or alias; a LEFT JOIN must start from `customers`, so that
    customers without orders stay.
    """
    start = select.args.get("from_")
    left, right = (start.this if start else None), join.this
    if not isinstance(left, exp.Table) or not isinstance(right, exp.Table):
        return False
    if {left.name.lower(), right.name.lower()} != {"customers", "orders"}:
        return False
    key = {
        (table.alias_or_name.lower(), "id" if table.name.lower() == "customers" else "customer_id")
        for table in (left, right)
    }
    condition = join.args.get("on")
    if not isinstance(condition, exp.EQ):
        return False
    columns = (condition.left, condition.right)
    if not all(isinstance(column, exp.Column) for column in columns):
        return False
    if {(column.table.lower(), column.name.lower()) for column in columns} != key:
        return False
    return _join_type(join) == INNER_JOIN or left.name.lower() == "customers"


def _comparison_comment(expressions: list[exp.Expression | None]) -> str | None:
    """A comment that compares INNER JOIN and LEFT JOIN and names the rows without a pair."""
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


def _evidence(expressions: list[exp.Expression | None]) -> tuple[dict[str, str], dict[str, str]]:
    """(confirmed, present): the first fragment of each criterion the code confirms, and of
    each criterion the work has at all.

    Only a join of a top-level SELECT can be confirmed; one inside a subquery or a CTE is only
    present. The comparison counts as present next to both kinds of join, and as confirmed
    next to both confirmed joins.
    """
    confirmed: dict[str, str] = {}
    present: dict[str, str] = {}
    for expression in expressions:
        if expression is None:
            continue
        for join in expression.find_all(exp.Join):
            if join.kind == "CROSS" and isinstance(join.parent, exp.Select):
                # `FROM orders o, customers c WHERE …` or an explicit CROSS JOIN is an inner
                # join the code cannot confirm: quoted with its condition, left to the teacher.
                present.setdefault(INNER_JOIN, join.parent.sql(comments=False))
                continue
            kind = _join_type(join)
            if kind is None:
                continue
            sql = join.sql(comments=False)
            present.setdefault(kind, sql)
            top_level = isinstance(expression, exp.Select) and join.parent is expression
            if top_level and _confirmed(expression, join):
                confirmed.setdefault(kind, sql)
    comment = _comparison_comment(expressions)
    joins = {INNER_JOIN, LEFT_JOIN}
    if comment is not None and joins <= present.keys():
        present[COMPARISON] = comment
        if joins <= confirmed.keys():
            confirmed[COMPARISON] = comment
    return confirmed, present


def _parse(text: str) -> list[exp.Expression | None]:
    try:
        expressions = parse(text, read="sqlite")
    except (SqlglotError, RecursionError):
        raise NotSql from None
    if not any(isinstance(e, (exp.Query, exp.DML, exp.DDL)) for e in expressions):
        raise NotSql
    return expressions


def check_submission(text: str, criteria: Section) -> ReviewResult:
    """Check the work against every points item of the criteria section; raises `NotSql`."""
    confirmed, present = _evidence(_parse(text))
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
        elif criterion in confirmed:
            results.append(
                ReviewCriterion(
                    criterion=criterion,
                    points=maximum,
                    maximum=maximum,
                    found=True,
                    fragment=confirmed[criterion][:FRAGMENT_LIMIT],
                )
            )
        elif criterion in present:
            results.append(
                ReviewCriterion(
                    criterion=criterion,
                    points=None,
                    maximum=maximum,
                    found=None,
                    fragment=present[criterion][:FRAGMENT_LIMIT],
                    advice=UNCONFIRMED_COMPARISON if criterion == COMPARISON else UNCONFIRMED,
                )
            )
        else:
            results.append(
                ReviewCriterion(
                    criterion=criterion,
                    points=0,
                    maximum=maximum,
                    found=False,
                    advice=ADVICE[criterion],
                )
            )
    return ReviewResult(criteria=results)


def _criterion_line(number: int, item: ReviewCriterion) -> str:
    head = f"{number}. {item.criterion} — "
    if item.points is None:
        quoted = f" Найдено: {item.fragment}" if item.fragment else ""
        return f"{head}{TEACHER_CHECK}.{quoted}"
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
