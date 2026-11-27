"""Deterministic recognition of confirmation, cancellation and publishing intent."""

import re
from typing import Literal

_CONFIRM = frozenset(
    {"подтверждаю", "подтверждаю публикацию", "подтвердить", "да", "да публикуй", "публикуй"}
)
# Phrases that can only mean «publish the preview»; bare «да» or «публикуй» are not among them.
_EXPLICIT_CONFIRM = frozenset({"подтверждаю", "подтверждаю публикацию", "подтвердить"})
_CANCEL = frozenset({"отмена", "отмени", "отменить", "отмени публикацию", "не публикуй", "нет"})
_PUBLISH_STEMS = ("опублик", "публику", "размест", "выложи")
_EDGE_PUNCTUATION = re.compile(r"^[\W_]+|[\W_]+$")
_SPACES = re.compile(r"\s+")
_WORD = re.compile(r"\w+")
_NEGATION = "не"
_NEGATION_WINDOW = 2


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


def is_explicit_confirmation(text: str) -> bool:
    return _normalize(text) in _EXPLICIT_CONFIRM


def has_publish_intent(text: str) -> bool:
    """True if a word carries a publishing stem and neither of the two words before it is «не»."""
    words = _WORD.findall(_normalize(text))
    for index, word in enumerate(words):
        if any(stem in word for stem in _PUBLISH_STEMS):
            if _NEGATION not in words[max(0, index - _NEGATION_WINDOW) : index]:
                return True
    return False
