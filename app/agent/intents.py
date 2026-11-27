"""Deterministic recognition of confirmation, cancellation and publishing intent."""

import re
from typing import Literal

_CONFIRM = frozenset(
    {"подтверждаю", "подтверждаю публикацию", "подтвердить", "да", "да публикуй", "публикуй"}
)
_CANCEL = frozenset({"отмена", "отмени", "отменить", "отмени публикацию", "не публикуй", "нет"})
_PUBLISH_STEMS = ("опублик", "публику", "размест", "выложи")
_EDGE_PUNCTUATION = re.compile(r"^[\W_]+|[\W_]+$")
_SPACES = re.compile(r"\s+")


def _normalize(text: str) -> str:
    text = text.lower().replace("ё", "е").replace(",", "").strip()
    text = _EDGE_PUNCTUATION.sub("", text)
    return _SPACES.sub(" ", text).strip()


def detect_confirmation(text: str) -> Literal["confirm", "cancel"] | None:
    """Classify the whole message; anything longer than a set phrase is not a confirmation."""
    normalized = _normalize(text)
    if normalized in _CONFIRM:
        return "confirm"
    if normalized in _CANCEL:
        return "cancel"
    return None


def has_publish_intent(text: str) -> bool:
    normalized = _normalize(text)
    return any(stem in normalized for stem in _PUBLISH_STEMS)
