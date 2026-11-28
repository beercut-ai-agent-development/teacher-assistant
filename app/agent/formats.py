"""Conflicting submission formats (D5): the server's lookup, the teacher's choice and the
pending question.

The conversation state `format_choices` maps a pair of conflicting sections (their anchors
sorted and joined with `|`) to the anchor the teacher chose.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

from app.agent.conversations import ConversationStore
from app.agent.drafting import format_conflict, names_submission_format, submission_formats
from app.sources.materials import Section, SectionHit

Sourced = Section | SectionHit
Pair = tuple[Sourced, Sourced]
Search = Callable[[str, str], Sequence[SectionHit]]  # (course id, query) -> hits


def pair_key(anchors: Sequence[str]) -> str:
    return "|".join(sorted(anchors))


def stored_choices(conversations: ConversationStore, conversation_id: str) -> dict[str, str]:
    return conversations.get_state(conversation_id).get("format_choices", {})


def store_choice(
    conversations: ConversationStore, conversation_id: str, anchors: Sequence[str], chosen: str
) -> None:
    choices = {**stored_choices(conversations, conversation_id), pair_key(anchors): chosen}
    conversations.update_state(conversation_id, format_choices=choices)


def pending_plan(plan: dict[str, Any], question: str, pair: Pair) -> dict[str, Any]:
    """The `pending_plan` of the conflict question: the pair in the order it was shown."""
    return {
        "plan": plan,
        "text": question,
        "conflict": [section.anchor for section in pair],
        "formats": [sorted(submission_formats(section.text)) for section in pair],
    }


def conflicts(sections: Sequence[Sourced], search: Search) -> list[Pair]:
    """Every pair of conflicting formats the turn's sections take part in, each once.

    Besides the pairs among `sections`, each section that names a submission format is checked
    against the server's own lookup in its course: `формат сдачи` and its document title.
    """
    pairs: dict[str, Pair] = {}

    def add(pair: Pair | None) -> None:
        if pair is not None:
            pairs.setdefault(pair_key([section.anchor for section in pair]), pair)

    for index, first in enumerate(sections):
        for second in sections[index + 1 :]:
            add(format_conflict([first, second]))
    looked_up: dict[tuple[str, str], Sequence[SectionHit]] = {}
    for section in sections:
        if not names_submission_format(section):
            continue
        key = (section.course_id, f"формат сдачи {section.document_title}")
        if key not in looked_up:
            looked_up[key] = search(*key)
        for other in looked_up[key]:
            add(format_conflict([section, other]))
    return list(pairs.values())


@dataclass
class Settled:
    """The teacher's choices for the turn's pairs: each rejected anchor maps to the chosen
    section, so the rejected one is replaced wherever the turn would use it."""

    chosen: dict[str, Sourced] = field(default_factory=dict)

    def kept(self, sections: Sequence[Sourced]) -> list[Sourced]:
        """`sections` with each rejected section replaced by the chosen one, each anchor once."""
        result: dict[str, Sourced] = {}
        for section in sections:
            section = self.chosen.get(section.anchor, section)
            result.setdefault(section.anchor, section)
        return list(result.values())

    def override(self, section: Sourced | None) -> Sourced | None:
        """The chosen section in place of `section`, if `section` was rejected."""
        return None if section is None else self.chosen.get(section.anchor)

    def titles(self) -> list[str]:
        """The source titles of the chosen sections, each once."""
        unique = {section.anchor: section for section in self.chosen.values()}
        return [section.ref().title for section in unique.values()]


def settle(
    pairs: Sequence[Pair], choices: dict[str, str], load: Callable[[str], Section | None]
) -> tuple[Settled, Pair | None]:
    """The choices for `pairs`, and the first pair the teacher has not chosen for yet.

    `load` reads the chosen section in full (a search hit carries a cut text).
    """
    settled = Settled()
    for pair in pairs:
        chosen = choices.get(pair_key([section.anchor for section in pair]))
        if chosen is None:
            return settled, pair
        rejected = next((s for s in pair if s.anchor != chosen), None)
        kept = next((s for s in pair if s.anchor == chosen), None)
        if rejected is None or kept is None:
            continue  # a stale choice for anchors that are no longer this pair
        settled.chosen[rejected.anchor] = load(chosen) or kept
    return settled, None
