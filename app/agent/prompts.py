"""Pieces of the planner's context: weekday names and the conversation's current draft."""

from dataclasses import dataclass
from datetime import datetime

WEEKDAYS = (
    "понедельник",
    "вторник",
    "среда",
    "четверг",
    "пятница",
    "суббота",
    "воскресенье",
)


@dataclass(frozen=True)
class CurrentDraft:
    id: str
    kind: str  # a Russian label, e.g. «задание»
    course: str
    group: str | None
    version: int
    title: str
    deadline: datetime | None
