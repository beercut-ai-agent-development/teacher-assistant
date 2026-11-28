"""Conversation history and per-conversation state."""

import json
import sqlite3
from typing import Any, Literal

from app.clock import Clock
from app.ids import new_id
from app.llm.client import ChatMessage

STATE_KEYS = frozenset({"last_draft_id", "last_preview_id", "awaiting_preview_id", "pending_plan"})


class ConversationStore:
    """Every write commits before returning (`with conn`), so no transaction is left open."""

    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def create(self, teacher_id: str) -> str:
        conversation_id = new_id("cnv")
        with self._conn:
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
        with self._conn:
            self._conn.execute(
                "INSERT INTO messages (conversation_id, role, content, created_at)"
                " VALUES (?, ?, ?, ?)",
                (conversation_id, role, content, self._clock.now().isoformat()),
            )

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
        with self._conn:
            state = {**self.get_state(conversation_id), **values}
            state = {key: value for key, value in state.items() if value is not None}
            self._conn.execute(
                "UPDATE conversations SET state_json = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), conversation_id),
            )
