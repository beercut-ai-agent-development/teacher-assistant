"""Conflicting submission formats (D5): the server's lookup, the teacher's choice and the
pending question.

The conversation state `format_choices` maps a pair of conflicting sections (their anchors
sorted and joined with `|`) to the anchor the teacher chose.
"""

from collections.abc import Callable, Sequence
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


def _resolver(choices: dict[str, str]) -> Callable[[str], str]:
    """The anchor that stands for `anchor` after every stored choice: following «chosen» until
    a section no stored pair rejects; in a cycle it stops before a section repeats."""
    rejected_for: dict[str, str] = {}
    for key, chosen in choices.items():
        for anchor in key.split("|"):
            if anchor != chosen:
                rejected_for[anchor] = chosen

    def resolve(anchor: str) -> str:
        seen = {anchor}
        while anchor in rejected_for and rejected_for[anchor] not in seen:
            anchor = rejected_for[anchor]
            seen.add(anchor)
        return anchor

    return resolve


class Settled:
    """The teacher's choices applied: a rejected section is replaced by the one that stands for
    it, so it is never shown, quoted or given to the model again."""

    def __init__(
        self,
        resolve: Callable[[str], str] = lambda anchor: anchor,
        load: Callable[[str], Section | None] = lambda anchor: None,
    ) -> None:
        self._resolve = resolve
        self._load = load
        self._replaced: dict[str, Sourced] = {}  # rejected anchor -> the section kept for it

    def one(self, section: Sourced) -> Sourced:
        """`section`, or the section kept in its place (read in full: a hit carries a cut
        text). A chosen section that no longer exists leaves `section` as it is."""
        if section.anchor in self._replaced:
            return self._replaced[section.anchor]
        target = self._resolve(section.anchor)
        if target == section.anchor:
            return section
        kept = self._load(target)
        if kept is None:
            return section
        self._replaced[section.anchor] = kept
        return kept

    def kept(self, sections: Sequence[Sourced]) -> list[Sourced]:
        """`sections` with each rejected section replaced by the kept one, each anchor once."""
        result: dict[str, Sourced] = {}
        for section in sections:
            section = self.one(section)
            result.setdefault(section.anchor, section)
        return list(result.values())

    def override(self, section: Sourced | None) -> Sourced | None:
        """The section kept in place of `section`, if `section` was rejected."""
        if section is None:
            return None
        kept = self.one(section)
        return None if kept.anchor == section.anchor else kept

    def titles(self) -> list[str]:
        """The source titles of the sections kept in place of rejected ones so far, each once."""
        unique = {section.anchor: section for section in self._replaced.values()}
        return [section.ref().title for section in unique.values()]


def settle(
    sections: Sequence[Sourced],
    search: Search,
    choices: dict[str, str],
    load: Callable[[str], Section | None],
) -> tuple[Settled, Pair | None]:
    """The stored choices applied to the turn's sections, and the first conflicting pair left.

    The choices are applied before pairs are built, so a new conflicting section is compared
    with the chosen one. Besides the pairs among `sections`, each section that names a
    submission format is checked against the server's own lookup in its course: `формат сдачи`
    and its document title.
    """
    settled = Settled(_resolver(choices), load)
    given = settled.kept(sections)
    for index, first in enumerate(given):
        for second in given[index + 1 :]:
            if (pair := format_conflict([first, second])) is not None:
                return settled, pair
    looked_up: dict[tuple[str, str], list[Sourced]] = {}
    for section in given:
        if not names_submission_format(section):
            continue
        key = (section.course_id, f"формат сдачи {section.document_title}")
        if key not in looked_up:
            looked_up[key] = settled.kept(search(*key))
        for other in looked_up[key]:
            if (pair := format_conflict([section, other])) is not None:
                return settled, pair
    return settled, None
