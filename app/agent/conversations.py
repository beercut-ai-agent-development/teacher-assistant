"""Conversation history and per-conversation state."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel

from app.clock import Clock
from app.db.connection import write_transaction
from app.ids import new_id
from app.llm.client import ChatMessage

STATE_KEYS = frozenset(
    {
        "last_draft_id",
        "last_preview_id",
        "awaiting_preview_id",
        "pending_plan",
        "pending_submission_id",
        # How many continuations kept that work waiting; the second one releases it.
        "pending_submission_tries",
        # The teacher's choices between conflicting submission formats (D5), for the whole
        # conversation: {"<anchor>|<anchor>" (the pair sorted): <chosen anchor>}.
        "format_choices",
        # The course the last turn settled: a later search that fits several courses keeps it.
        "last_course_id",
    }
)
TITLE_LENGTH = 80


class ConversationInfo(BaseModel):
    id: str
    created_at: datetime
    title: str
    messages: int


class StoredMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    created_at: datetime


class ConversationStore:
    """Every write runs in `write_transaction`: its own commit, or a savepoint in a caller's."""

    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def create(self, teacher_id: str) -> str:
        conversation_id = new_id("cnv")
        with write_transaction(self._conn):
            self._conn.execute(
                "INSERT INTO conversations (id, teacher_id, state_json, created_at)"
                " VALUES (?, ?, '{}', ?)",
                (conversation_id, teacher_id, self._clock.now().isoformat()),
            )
        return conversation_id

    def exists(self, conversation_id: str, teacher_id: str) -> bool:
        row = self._conn.execute(
            "SELECT 1 FROM conversations WHERE id = ? AND teacher_id = ?",
            (conversation_id, teacher_id),
        ).fetchone()
        return row is not None

    def append(
        self, conversation_id: str, role: Literal["user", "assistant"], content: str
    ) -> None:
        with write_transaction(self._conn):
            self._conn.execute(
                "INSERT INTO messages (conversation_id, role, content, created_at)"
                " VALUES (?, ?, ?, ?)",
                (conversation_id, role, content, self._clock.now().isoformat()),
            )

    def list(self, teacher_id: str) -> list[ConversationInfo]:
        """The teacher's conversations, newest first, titled by their first teacher message."""
        rows = self._conn.execute(
            "SELECT c.id, c.created_at,"
            " (SELECT COUNT(*) FROM messages AS m WHERE m.conversation_id = c.id) AS messages,"
            " (SELECT m.content FROM messages AS m WHERE m.conversation_id = c.id"
            "  AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first_text"
            " FROM conversations AS c WHERE c.teacher_id = ?"
            " ORDER BY c.created_at DESC, c.rowid DESC",
            (teacher_id,),
        ).fetchall()
        return [
            ConversationInfo(
                id=row["id"],
                created_at=row["created_at"],
                title=(row["first_text"] or "")[:TITLE_LENGTH],
                messages=row["messages"],
            )
            for row in rows
        ]

    def messages(self, conversation_id: str) -> list[StoredMessage]:
        rows = self._conn.execute(
            "SELECT role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY id",
            (conversation_id,),
        ).fetchall()
        return [StoredMessage(**dict(row)) for row in rows]

    def history(self, conversation_id: str, limit: int = 12) -> list[ChatMessage]:
        rows = self._conn.execute(
            "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?",
            (conversation_id, limit),
        ).fetchall()
        return [ChatMessage(role=row["role"], content=row["content"]) for row in reversed(rows)]

    def user_texts(self, conversation_id: str) -> list[str]:
        rows = self._conn.execute(
            "SELECT content FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id",
            (conversation_id,),
        ).fetchall()
        return [row["content"] for row in rows]

    def get_state(self, conversation_id: str) -> dict[str, Any]:
        row = self._conn.execute(
            "SELECT state_json FROM conversations WHERE id = ?", (conversation_id,)
        ).fetchone()
        return {} if row is None else json.loads(row["state_json"])

    def update_state(self, conversation_id: str, **values: Any) -> None:
        """Merge `values` into the state; a value of None removes that key."""
        unknown = set(values) - STATE_KEYS
        if unknown:
            raise ValueError(f"unknown conversation state keys: {sorted(unknown)}")
        with write_transaction(self._conn):
            state = {**self.get_state(conversation_id), **values}
            state = {key: value for key, value in state.items() if value is not None}
            self._conn.execute(
                "UPDATE conversations SET state_json = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), conversation_id),
            )
