"""One agent turn: the model fills a plan, the server executes it, the model writes prose.

The planner sees only the teacher's words and the server's state; source texts reach the model
only after the plan is fixed, so they cannot choose an action.
"""

import time
from collections.abc import Callable, Sequence
from datetime import date, datetime
from typing import Any

from app.agent import compose, render
from app.agent.deps import AgentDeps
from app.agent.drafting import (
    MIN_LESSON_MINUTES,
    assignment_body,
    base_document,
    context_sections,
    find_requirements,
    format_conflict,
    insert_addition,
    lesson_plan_body,
    numbered_lines,
    replace_line,
    replace_text,
    slides_plan,
    stage_durations,
    submission_formats,
)
from app.agent.grounding import asks_deadline, stated_dates
from app.agent.plan import (
    PREVIOUS_LIMIT,
    PlannerContext,
    TurnPlan,
    asks_to_add,
    asks_to_create,
    ground_plan,
    make_plan,
    match_course,
    match_side,
    replacement_request,
)
from app.agent.prompts import CurrentDraft
from app.agent.reply import (
    TIME_LIMIT_TEXT,
    AgentReply,
    ReplyFile,
    ReviewReply,
    TraceStep,
    append_step,
    llm_unavailable_text,
)
from app.agent.review import NotSql, ReviewResult, check_submission
from app.agent.tools import (
    ToolContext,
    ToolRegistry,
    ToolResult,
    accessible_courses,
    course_groups,
    resolve_course,
)
from app.clock import TZ, parse_local_datetime
from app.drafts import Draft, DraftKind, DraftNotFound
from app.export.pptx import TemplateName
from app.llm.client import ChatMessage, LLMClient, LLMError, LLMResponse, ToolSpec
from app.sources.materials import Section, SectionHit, SourceRef
from app.sources.schedule import SourceUnavailable

# The assignment is saved last and becomes current; slides are a file, not a draft.
_CREATION_ORDER = ("lesson_plan", "slides", "announcement", "assignment")


class _TimeLimit(Exception):
    """The turn budget ran out before a model request."""


class _BudgetedLLM:
    """Counts the turn's model requests and stops the turn before one past its budget.

    `offline` records whether any request was answered by the offline stand-in.
    """

    def __init__(
        self, inner: LLMClient, *, timer: Callable[[], float], started: float, budget: float
    ) -> None:
        self._inner = inner
        self._timer = timer
        self._started = started
        self._budget = budget
        self.calls = 0
        self.offline = False

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        if self._timer() - self._started >= self._budget:
            raise _TimeLimit
        self.calls += 1
        response = self._inner.complete(
            messages,
            tools=tools,
            max_tokens=max_tokens,
            temperature=temperature,
            response_format=response_format,
        )
        self.offline = self.offline or response.offline
        return response


class TurnRunner:
    """Executes one turn; `llm_calls` is the number of model requests of the last `run`."""

    def __init__(
        self,
        *,
        llm: LLMClient,
        registry: ToolRegistry,
        constrained: bool = True,
        turn_budget_seconds: float = 90.0,
        timer: Callable[[], float] = time.monotonic,
    ) -> None:
        self._llm = llm
        self._registry = registry
        self._constrained = constrained
        self._turn_budget_seconds = turn_budget_seconds
        self._timer = timer
        self.llm_calls = 0

    def run(
        self,
        *,
        deps: AgentDeps,
        teacher_id: str,
        reply: AgentReply,
        text: str,
        started: float,
        presentation_template: TemplateName = "sage",
        submission_id: str | None = None,
    ) -> str | None:
        """Fill `reply` and return the id of the preview the turn prepared, if any.

        `submission_id` is a work attached to this message: the turn reviews it.
        """
        llm = _BudgetedLLM(
            self._llm, timer=self._timer, started=started, budget=self._turn_budget_seconds
        )
        turn = _Turn(
            deps,
            teacher_id,
            reply,
            llm,
            self._registry,
            self._constrained,
            presentation_template,
            submission_id,
        )
        try:
            turn.execute(text)
        except _TimeLimit:
            reply.status = "time_limit"
            reply.sources = []
            turn.parts, turn.preview_id = [TIME_LIMIT_TEXT], None
        finally:
            self.llm_calls = llm.calls
        reply.offline = llm.offline
        if llm.offline:
            # The last part of the turn: the orchestrator only adds notices and a preview after it.
            turn.parts.append(render.OFFLINE_NOTE)
        reply.text = "\n\n".join(turn.parts)
        return turn.preview_id


def _pair_key(anchors: Sequence[str]) -> str:
    """The key of a pair of conflicting sections in `format_choices`: the anchors sorted."""
    return "|".join(sorted(anchors))


def _lesson_date(lesson: dict[str, Any]) -> date:
    return datetime.strptime(lesson["date"], "%d.%m.%Y").date()


class _Turn:
    """State of one turn: the plan, the resolved course and group, and the reply parts."""

    ctx: ToolContext  # set once the turn knows the text that tools read for intent

    def __init__(
        self,
        deps: AgentDeps,
        teacher_id: str,
        reply: AgentReply,
        llm: LLMClient,
        registry: ToolRegistry,
        constrained: bool,
        presentation_template: TemplateName,
        submission_id: str | None,
    ) -> None:
        self.deps = deps
        self.teacher_id = teacher_id
        self.reply = reply
        self.llm = llm
        self.registry = registry
        self.constrained = constrained
        self.presentation_template = presentation_template
        self.submission_id = submission_id
        self.cid = reply.conversation_id
        self.today = deps.clock.now().astimezone(TZ).date()
        self.courses = accessible_courses(deps, teacher_id)
        self.groups = course_groups(deps, [c["id"] for c in self.courses])
        self.parts: list[str] = []
        self.preview_id: str | None = None
        self.plan = TurnPlan()
        self.question = ""
        self.course: dict[str, str] | None = None
        self.group: str | None = None
        self.draft_sources: list[SourceRef] = []
        self.saved_kinds: set[str] = set()

    # --- 4.1 the plan -------------------------------------------------------------------------

    def execute(self, text: str) -> None:
        state = self.deps.conversations.get_state(self.cid)
        pending = state.get("pending_plan")
        if self.submission_id is not None:
            # The attached work waits for its review across a clarification (D4).
            self.deps.conversations.update_state(self.cid, pending_submission_id=self.submission_id)
        review_id = self.submission_id or state.get("pending_submission_id")
        if pending is not None:
            # A new turn withdraws the clarifying question whatever the answer is.
            self.deps.conversations.update_state(self.cid, pending_plan=None)
        plan = None if pending is None else self._resumed(pending, text)
        resumed = plan is not None
        if plan is not None:
            self.question = pending["text"]
            user_text = f"{pending['text']}\n{text}"
        else:
            self.question = user_text = text
            plan = self._planned(text)
            if plan is None:
                return
        plan = self._deadline_from_message(plan)
        if plan is None:
            return
        if not resumed:
            # After the deadline rule: an echoed deadline it drops does not clear `make`.
            plan = self._only_what_was_asked(plan, text)
        self.plan = plan
        self.ctx = ToolContext(
            deps=self.deps,
            teacher_id=self.teacher_id,
            conversation_id=self.cid,
            request_id=self.reply.request_id,
            trace_id=self.reply.trace_id,
            user_text=user_text,
        )
        if not self._resolve_scope():
            return
        if review_id is not None:
            # A message without a work continues the review unless it asks for something else,
            # and only if it finds the assignment: one chance, then the work is forgotten and
            # the message is an ordinary turn.
            if self.submission_id is not None:
                self._review(review_id)
                return
            if not self._other_action():
                parts, course = len(self.parts), self.course
                if self._review(review_id):
                    return
                del self.parts[parts:]
                self.course = course
                self.deps.conversations.update_state(self.cid, pending_plan=None)
            self.deps.conversations.update_state(self.cid, pending_submission_id=None)
        if not plan.make and (plan.edit or plan.deadline or plan.publish):
            self._current_draft_work()
        elif plan.make:
            self._create()
        elif plan.schedule != "none" or plan.search:
            self._answer()
        else:
            self._small_talk()

    def _other_action(self) -> bool:
        plan = self.plan
        return bool(
            plan.make or plan.edit or plan.deadline or plan.publish or plan.schedule != "none"
        )

    def _resumed(self, pending: dict[str, Any], text: str) -> TurnPlan | None:
        if "conflict" in pending:
            # The question of D5: the reply chooses one of two format sections.
            side = match_side(text, pending["formats"])
            if side is None:
                return None
            choices = self.deps.conversations.get_state(self.cid).get("format_choices", {})
            choices[_pair_key(pending["conflict"])] = pending["conflict"][side]
            self.deps.conversations.update_state(self.cid, format_choices=choices)
            return TurnPlan.model_validate(pending["plan"])
        offered = [c for c in self.courses if c["id"] in pending["courses"]]
        course = match_course(text, offered)
        if course is None:
            return None
        return TurnPlan.model_validate(pending["plan"]).model_copy(
            update={"course": course["title"]}
        )

    def _planned(self, text: str) -> TurnPlan | None:
        # `Agent.handle` has already stored the current message: it is the last one.
        previous = self.deps.conversations.user_texts(self.cid)[:-1]
        context = PlannerContext(
            now=self.deps.clock.now().astimezone(TZ),
            courses=[(c["title"], self.groups[c["id"]]) for c in self.courses],
            draft=self._planner_draft(),
            previous=previous,
        )
        try:
            plan = make_plan(self.llm, context, text, constrained=self.constrained)
        except LLMError as exc:
            self._unavailable(exc)
            return None
        return ground_plan(plan, [text, *previous[-PREVIOUS_LIMIT:]])

    def _only_what_was_asked(self, plan: TurnPlan, text: str) -> TurnPlan:
        """A repeated request to create the current draft's kind is about that draft (3.5).

        The model repeats an old `make` when the teacher only sets a deadline, publishes or
        edits; a kind the current draft is not of, or no draft at all, keeps `make`.
        """
        draft = self._current_draft()
        if (
            (plan.deadline or plan.publish or plan.edit)
            and draft is not None
            and draft.kind.value in plan.make
            and not asks_to_create(text)
        ):
            plan = plan.model_copy(update={"make": []})
        return plan

    def _deadline_from_message(self, plan: TurnPlan) -> TurnPlan | None:
        """Keep a deadline only if the question of the turn names its date (spec 3.5).

        None when nothing is left to do: the turn then ends with the server's notice.
        """
        if not plan.deadline:
            return plan
        try:
            stated = parse_local_datetime(plan.deadline)
        except ValueError:
            return plan  # the tool reports a deadline it cannot read
        if stated.astimezone(TZ).date() in stated_dates(self.question, self.today):
            return plan
        plan = plan.model_copy(update={"deadline": ""})
        draft = self._current_draft()
        if draft is not None and draft.current.deadline == stated:
            return plan  # the current draft's own deadline, echoed from the context
        # `Agent.handle` has already stored the current message: it is the last one.
        earlier = self.deps.conversations.user_texts(self.cid)[:-1]
        named_before = any(
            stated.astimezone(TZ).date() in stated_dates(t, self.today) for t in earlier
        )
        code = "deadline_earlier" if named_before else "deadline_ignored"
        self.parts.append(render.DEADLINE_NOTICES[code])
        has_action = plan.make or plan.edit or plan.publish or plan.schedule != "none"
        return plan if has_action or plan.search else None

    def _current_draft(self) -> Draft | None:
        draft_id = self.deps.conversations.get_state(self.cid).get("last_draft_id")
        if draft_id is None:
            return None
        try:
            return self.deps.drafts.get(draft_id=draft_id, teacher_id=self.teacher_id)
        except DraftNotFound:
            return None

    def _planner_draft(self) -> CurrentDraft | None:
        draft = self._current_draft()
        if draft is None:
            return None
        titles = {c["id"]: c["title"] for c in self.courses}
        current = draft.current
        return CurrentDraft(
            id=draft.id,
            kind=render.KIND_NAMES[draft.kind],
            course=titles.get(draft.course_id, draft.course_id),
            group=current.group_id,
            version=current.version,
            title=current.title,
            deadline=None if current.deadline is None else current.deadline.astimezone(TZ),
        )

    # --- 4.2 course and group -----------------------------------------------------------------

    def _resolve_scope(self) -> bool:
        teacher_groups = sorted({group for groups in self.groups.values() for group in groups})
        if self.plan.group:
            needle = self.plan.group.casefold()
            self.group = next((g for g in teacher_groups if g.casefold() == needle), None)
            if self.group is None:
                self.parts.append(render.unknown_group_text(teacher_groups))
                return False
        if self.plan.course:
            self.course = resolve_course(self.courses, self.plan.course)
            if self.course is None:
                self.parts.append(render.unknown_course_text(self.courses))
                return False
            course_groups = self.groups[self.course["id"]]
            if self.group is not None and self.group not in course_groups:
                self.parts.append(render.unknown_group_text(course_groups))
                return False
        elif self.group is not None:
            owners = [c for c in self.courses if self.group in self.groups[c["id"]]]
            if len(owners) == 1:
                self.course = owners[0]
        return True

    # --- tools --------------------------------------------------------------------------------

    def _tool(self, name: str, **arguments: Any) -> ToolResult:
        args = {key: value for key, value in arguments.items() if value is not None}
        result = self.registry.execute(self.ctx, name, args)
        append_step(
            self.reply,
            TraceStep(
                tool=name,
                status=result.status,
                detail_code=result.detail_code,
                sources=result.sources,
            ),
        )
        if result.draft_id is not None:
            self.reply.draft_id = result.draft_id
        return result

    def _course_id(self) -> str | None:
        return None if self.course is None else self.course["id"]

    def _course_by_id(self, course_id: str) -> dict[str, str] | None:
        return next((c for c in self.courses if c["id"] == course_id), None)

    def _schedule(self, period: str, *, infer_course: bool) -> ToolResult:
        result = self._tool(
            "get_schedule", period=period, course=self._course_id(), group=self.group
        )
        course_ids = {lesson["course_id"] for lesson in result.data.get("lessons", [])}
        if infer_course and self.course is None and len(course_ids) == 1:
            self.course = self._course_by_id(course_ids.pop())
        return result

    def _search(self, query: str, *, empty_text: str | None = None) -> list[SectionHit] | None:
        """Hits of the search, or None when a server text ends the turn.

        `empty_text` replaces the server's text for a search that found nothing.
        """
        course_title = None if self.course is None else self.course["title"]
        result = self._tool("search_course", query=query, course=self._course_id())
        if result.status == "needs_clarification":
            self._ask_course(result.data["courses"])
            return None
        if result.status == "empty":
            self.parts.append(empty_text or render.materials_empty(query, course_title))
            return None
        if result.status != "ok":
            self.parts.append(render.tool_problem(result))
            return None
        # The tool returns the hits in rank order; their scores are not needed here.
        hits = [
            SectionHit(
                anchor=hit["anchor"],
                course_id=hit["course_id"],
                document_title=hit["document"],
                section_title=hit["section"],
                text=hit["text"],
                score=0.0,
            )
            for hit in result.data["hits"]
        ]
        if self.course is None:
            self.course = self._course_by_id(hits[0].course_id)
        return hits

    def _ask_course(self, courses: Sequence[dict[str, str]]) -> None:
        pending = {
            "plan": self.plan.model_dump(),
            "text": self.question,
            "courses": [c["id"] for c in courses],
        }
        self.deps.conversations.update_state(self.cid, pending_plan=pending)
        self.parts.append(render.clarify_course(courses))

    # --- D5 conflicting submission formats ----------------------------------------------------

    def _chosen(self, pair: tuple[Section | SectionHit, Section | SectionHit]) -> str | None:
        """The anchor the teacher chose for this pair earlier; else None and the question asked."""
        choices = self.deps.conversations.get_state(self.cid).get("format_choices", {})
        chosen = choices.get(_pair_key([section.anchor for section in pair]))
        if chosen is None:
            plan = self.plan
            if self.course is not None:
                plan = plan.model_copy(update={"course": self.course["title"]})
            pending = {
                "plan": plan.model_dump(),
                "text": self.question,
                "conflict": [section.anchor for section in pair],
                "formats": [sorted(submission_formats(section.text)) for section in pair],
            }
            self.deps.conversations.update_state(self.cid, pending_plan=pending)
            self.parts.append(render.format_conflict(*pair))
            self.reply.sources = [section.ref() for section in pair]
        return chosen

    def _format_section(
        self, base_format: Section | None, hits: Sequence[SectionHit]
    ) -> tuple[bool, Section | None]:
        """(go on, the format section to quote) for an assignment, slides or a review.

        Besides the hits, the server looks up the base document's format in the same course by
        itself (no trace step). No conflict gives no section to replace the base one; a conflict
        without a stored choice asks the teacher and stops the turn; a stored choice gives the
        chosen section.
        """
        if base_format is None:
            return True, None
        try:
            found = self.deps.materials.search(
                course_ids=[base_format.course_id],
                query=f"формат сдачи {base_format.document_title}",
            )
            for other in [*hits, *found]:
                pair = format_conflict([base_format, other])
                if pair is not None:
                    break
            else:
                return True, None
            chosen = self._chosen(pair)
            if chosen is None:
                return False, None
            section = self.deps.materials.get_section(chosen)
        except SourceUnavailable:
            self.parts.append(render.MATERIALS_UNAVAILABLE)
            return False, None
        return True, section or base_format

    def _publish(self) -> None:
        result = self._tool("prepare_publication")
        if result.status == "ok":
            self.preview_id = result.preview_id
        else:
            self.parts.append(render.tool_problem(result))

    # --- model texts and their guards ---------------------------------------------------------

    def _unavailable(self, exc: LLMError) -> None:
        self.reply.status = "llm_unavailable"
        self.parts.append(llm_unavailable_text(exc.code))

    def _ungrounded(
        self, text: str, section_texts: Sequence[str], lessons: Sequence[dict[str, Any]]
    ) -> set[date]:
        allowed = [*self.deps.conversations.user_texts(self.cid), *section_texts]
        extra = {_lesson_date(lesson) for lesson in lessons}
        return compose.ungrounded_dates(text, allowed, self.today, extra)

    def _date_guard(
        self, text: str, section_texts: Sequence[str], lessons: Sequence[dict[str, Any]]
    ) -> bool:
        """True (and the server's notice added) if the model wrote a date no source states."""
        dates = self._ungrounded(text, section_texts, lessons)
        if dates:
            listed = ", ".join(day.strftime("%d.%m.%Y") for day in sorted(dates))
            self.parts.append(render.DATE_GUARD_DRAFT.format(dates=listed))
        return bool(dates)

    def _fallback(self, note: str, hits: Sequence[SectionHit]) -> None:
        self.parts.append(render.sections_fallback(note, hits))
        self.reply.sources = [hit.ref() for hit in hits[: render.FALLBACK_SECTIONS]]

    # --- 4.4 an answer ------------------------------------------------------------------------

    def _answer(self) -> None:
        lessons: list[dict[str, Any]] = []
        period = self.plan.schedule
        if period != "none":
            course_title = None if self.course is None else self.course["title"]
            # The answer does not narrow the search to a course the teacher did not name.
            result = self._schedule(period, infer_course=False)
            if result.status == "ok":
                lessons = result.data["lessons"]
                self.parts.append(
                    render.schedule_block(
                        period,
                        lessons,
                        today=self.today,
                        course_title=course_title,
                        group=self.group,
                    )
                )
            elif result.status == "empty":
                self.parts.append(
                    render.schedule_empty(
                        period, today=self.today, course_title=course_title, group=self.group
                    )
                )
            else:
                self.parts.append(render.tool_problem(result))
        if self.plan.search:
            hits = self._search(self.plan.search)
            if hits is not None:
                self._answer_from(hits, lessons)

    def _answer_from(self, hits: list[SectionHit], lessons: list[dict[str, Any]]) -> None:
        facts: list[str] = []
        chosen_number: int | None = None
        pair = format_conflict(hits)
        if pair is not None:
            chosen = self._chosen(pair)
            if chosen is None:
                return  # the conflict question ends the turn without a model request
            chosen_number = next(n for n, hit in enumerate(hits, start=1) if hit.anchor == chosen)
            facts.append(render.chosen_requirement(chosen_number))
        if asks_deadline(self.question) and not any(
            stated_dates(hit.text, self.today) for hit in hits
        ):
            facts.append(render.DEADLINE_ABSENT)
            self.parts.append(render.DEADLINE_ABSENT)
        try:
            text = compose.answer(
                self.llm, question=self.question, sections=hits, facts=facts, lessons=lessons
            )
        except LLMError as exc:
            self.reply.status = "llm_unavailable"
            self._fallback(render.LLM_FALLBACK_NOTE.format(code=exc.code), hits)
            return
        if self._ungrounded(text, [hit.text for hit in hits], lessons):
            self._fallback(render.DATE_GUARD_NOTE, hits)
            return
        cited = compose.cited_numbers(text, len(hits)) or [1]
        if chosen_number is not None:
            # The server's part names the chosen section, so it is listed among the sources.
            self.parts.append(render.chosen_requirement(chosen_number))
            cited = sorted({*cited, chosen_number})
        numbered = [(n, hits[n - 1].ref()) for n in cited]
        self.parts += [text, render.sources_block(numbered)]
        self.reply.sources = [ref for _, ref in numbered]

    def _small_talk(self) -> None:
        # The teacher's messages only: the assistant's replies quote materials and drafts.
        history = [
            ChatMessage(role="user", content=text)
            for text in self.deps.conversations.user_texts(self.cid)
        ]
        try:
            self.parts.append(compose.small_talk(self.llm, history=history))
        except LLMError as exc:
            self._unavailable(exc)

    # --- 4.5 new drafts -----------------------------------------------------------------------

    def _create(self) -> None:
        make = self.plan.make
        schedule: ToolResult | None = None
        lessons: list[dict[str, Any]] = []
        # Slides need the lesson and the materials exactly like a lesson plan.
        if self.plan.schedule != "none" or "lesson_plan" in make or "slides" in make:
            period = "next" if self.plan.schedule == "none" else self.plan.schedule
            schedule = self._schedule(period, infer_course=True)
            lessons = schedule.data.get("lessons", []) if schedule.status == "ok" else []
        query = self.plan.search or (lessons[0]["topic"] if lessons else self.question)
        hits: list[SectionHit] = []
        if {"lesson_plan", "slides", "assignment"} & set(make):
            found = self._search(query)
            if found is None:
                return
            hits = found
        if self.course is None and len(self.courses) == 1:
            self.course = self.courses[0]
        course = self.course
        if course is None:
            self._ask_course(self.courses)
            return
        # The course may have been settled after the schedule: only its lessons count.
        lessons = [lesson for lesson in lessons if lesson["course_id"] == course["id"]]
        lesson = lessons[0] if lessons else None
        try:
            base = base_document(hits, self.deps.materials.document_sections)
        except SourceUnavailable:
            self.parts.append(render.MATERIALS_UNAVAILABLE)
            return
        context = context_sections(hits, base)
        format_override: Section | None = None
        if {"slides", "assignment"} & set(make):
            # Both quote the format section: two formats in the materials stop the turn (D5).
            go_on, format_override = self._format_section(
                find_requirements(hits, base).format, hits
            )
            if not go_on:
                return
        for kind in _CREATION_ORDER:
            if kind not in make:
                continue
            if kind == "lesson_plan":
                go_on = self._lesson_plan(course, schedule, lesson, context)
            elif kind == "slides":
                go_on = self._slides(course, base, context, lesson, query, format_override)
            elif kind == "announcement":
                go_on = self._announcement(course, lessons)
            else:
                go_on = self._assignment(course, hits, base, lesson, query, format_override)
            if not go_on:
                break
        # Publish only if every draft kind asked for was saved: else the current draft may be
        # another one than the teacher asked to publish. Slides are not a draft: a request for
        # slides alone has nothing to publish.
        drafts_asked = set(make) - {"slides"}
        if self.plan.publish and drafts_asked and drafts_asked <= self.saved_kinds:
            self._publish()
        elif self.plan.publish and not drafts_asked and self.reply.files:
            self.parts.append(render.NOT_PUBLISHABLE)
        if self.draft_sources:
            self.reply.sources = self.draft_sources
            self.parts.append(render.sources_block(list(enumerate(self.draft_sources, start=1))))

    def _draft_group(self, course: dict[str, str], lesson: dict[str, Any] | None) -> str | None:
        if lesson is not None:
            return lesson["group"]
        if self.group is not None:
            return self.group
        groups = self.groups[course["id"]]
        return groups[0] if len(groups) == 1 else None

    def _lesson_plan(
        self,
        course: dict[str, str],
        schedule: ToolResult | None,
        lesson: dict[str, Any] | None,
        context: list[Section],
    ) -> bool:
        """Save the lesson plan; False if the model failed and the other drafts must wait."""
        if schedule is not None and schedule.status == "unavailable":
            self.parts.append(render.SCHEDULE_UNAVAILABLE)
            return True
        if lesson is None:
            self.parts.append(render.LESSON_NOT_FOUND)
            return True
        if lesson["duration_minutes"] < MIN_LESSON_MINUTES:
            self.parts.append(render.LESSON_TOO_SHORT)
            return True
        try:
            fields = compose.lesson_plan_fields(
                self.llm,
                lesson=lesson,
                durations=stage_durations(lesson["duration_minutes"]),
                sections=context,
                constrained=self.constrained,
            )
        except LLMError as exc:
            self._unavailable(exc)
            return False
        written = "\n".join(fields.model_dump().values())
        if not self._date_guard(written, [s.text for s in context], [lesson]):
            self._save(
                course,
                "lesson_plan",
                group=lesson["group"],
                title=f"План занятия: {lesson['topic']}",
                body=lesson_plan_body(lesson, fields),
                source_anchors=[s.anchor for s in context],
            )
        return True

    def _slides(
        self,
        course: dict[str, str],
        base: list[Section],
        context: list[Section],
        lesson: dict[str, Any] | None,
        query: str,
        format_override: Section | None,
    ) -> bool:
        """Build the deck; False if the model failed and the other kinds must wait."""
        try:
            points = compose.slides_points(self.llm, sections=context, constrained=self.constrained)
        except LLMError as exc:
            self._unavailable(exc)
            return False
        lessons = [lesson] if lesson is not None else []
        if self._date_guard("\n".join(points), [s.text for s in context], lessons):
            return True
        if lesson is not None:
            topic = lesson["topic"]
        else:
            topic = base[0].document_title if base else query
        group = self._draft_group(course, lesson)
        deck, quoted = slides_plan(
            topic=topic,
            course_title=course["title"],
            group=group,
            base_sections=base,
            context=context,
            points=points,
            format_override=format_override,
        )
        result = self._tool(
            "export_presentation",
            course=course["id"],
            group=group,
            template=self.presentation_template,
            plan=deck.model_dump(),
            source_anchors=[s.anchor for s in quoted],
        )
        if result.status != "ok" or result.file_id is None:
            self.parts.append(render.tool_problem(result))
            return True
        name = result.data["name"]
        self.reply.files.append(
            ReplyFile(
                id=result.file_id,
                name=name,
                kind="pptx",
                size=result.data["size"],
                url=f"/api/files/{result.file_id}",
            )
        )
        self.parts.append(render.slides_ready(name, result.data["slides"]))
        self._add_sources(result.sources)
        return True

    def _announcement(self, course: dict[str, str], lessons: list[dict[str, Any]]) -> bool:
        group = self._draft_group(course, None)
        try:
            body = compose.announcement(
                self.llm,
                request=self.question,
                course_title=course["title"],
                group=group,
                lessons=lessons,
            )
        except LLMError as exc:
            self._unavailable(exc)
            return False
        if not self._date_guard(body, [], lessons):
            self._save(
                course,
                "announcement",
                group=group,
                title=f"Объявление для группы {group}" if group else "Объявление",
                body=body,
                deadline=self.plan.deadline or None,
            )
        return True

    def _assignment(
        self,
        course: dict[str, str],
        hits: list[SectionHit],
        base: list[Section],
        lesson: dict[str, Any] | None,
        query: str,
        format_override: Section | None,
    ) -> bool:
        requirements = find_requirements(hits, base, format_override=format_override)
        quoted = requirements.sections
        topic = lesson["topic"] if lesson else query
        title = requirements.document_title or f"Задание: {topic}"
        suggestions: str | None = None
        note: str | None = None
        try:
            written = compose.suggestions(self.llm, title=title, sections=quoted)
        except LLMError as exc:
            self.reply.status = "llm_unavailable"
            note = render.SUGGESTIONS_SKIPPED.format(code=exc.code)
        else:
            if self._ungrounded(written, [s.text for s in quoted], []):
                note = render.SUGGESTIONS_SKIPPED_DATES
            else:
                suggestions = written
        self._save(
            course,
            "assignment",
            group=self._draft_group(course, lesson),
            title=title,
            body=assignment_body(requirements, suggestions),
            deadline=self.plan.deadline or None,
            source_anchors=[s.anchor for s in quoted],
        )
        if note is not None:
            self.parts.append(note)
        return True

    def _save(
        self,
        course: dict[str, str],
        kind: str,
        *,
        group: str | None,
        title: str,
        body: str,
        **extra: Any,
    ) -> None:
        result = self._tool(
            "save_draft",
            kind=kind,
            course=course["id"],
            group=group,
            title=title,
            body=body,
            **extra,
        )
        if result.status != "ok" or result.draft_id is None:
            self.parts.append(render.tool_problem(result))
            return
        # Read the draft back: the tool may have defaulted or ignored the deadline.
        draft = self.deps.drafts.get(draft_id=result.draft_id, teacher_id=self.teacher_id)
        current = draft.current
        self.parts.append(
            render.draft_saved(
                kind=draft.kind,
                version=current.version,
                course_title=course["title"],
                group=current.group_id,
                title=current.title,
                body=current.body,
                deadline=current.deadline,
            )
        )
        if draft.kind == DraftKind.ASSIGNMENT and current.deadline is None:
            self.parts.append(render.DEADLINE_MISSING)
        self.saved_kinds.add(kind)
        self._add_sources(result.sources)

    def _add_sources(self, sources: Sequence[SourceRef]) -> None:
        """Add the sources of a saved draft or a built file, each anchor once."""
        seen = {source.anchor for source in self.draft_sources}
        for source in sources:
            if source.anchor not in seen:
                seen.add(source.anchor)
                self.draft_sources.append(source)

    # --- 4.6 the current draft ----------------------------------------------------------------

    def _current_draft_work(self) -> None:
        draft = self._current_draft()
        if draft is None:
            if self.plan.publish:
                self._publish()
            else:
                self.parts.append(render.NO_DRAFT)
            return
        body: str | None = None
        if self.plan.edit:
            body = self._edited(draft.current.body)
            if body is None:
                return
        if body is not None or self.plan.deadline:
            result = self._tool("update_draft", body=body, deadline=self.plan.deadline or None)
            if result.status != "ok":
                self.parts.append(render.tool_problem(result))
                return
            current = self.deps.drafts.get(draft_id=draft.id, teacher_id=self.teacher_id).current
            self.parts.append(
                render.draft_updated(
                    kind=draft.kind,
                    version=current.version,
                    body=None if body is None else current.body,
                    deadline=current.deadline,
                )
            )
        if self.plan.publish:
            self._publish()

    def _edited(self, current: str) -> str | None:
        """The new body of an edit; the server applies it, so the rest stays verbatim.

        None (with the reply part added) when the edit stops the turn.
        """
        request = self.question
        replacement = replacement_request(request)
        named = None if replacement is None else replace_text(current, *replacement)
        try:
            if asks_to_add(request):
                written = compose.addition(self.llm, request=request, body=current)
                body: str | None = insert_addition(current, written)
            elif named is not None:
                written, body = "", named  # the teacher's own words: no model, no date guard
            else:
                edit = compose.revision(
                    self.llm,
                    request=request,
                    lines=numbered_lines(current),
                    constrained=self.constrained,
                )
                written, body = edit.text, replace_line(current, edit.line, edit.text)
        except LLMError as exc:
            self._unavailable(exc)
            return None
        if self._date_guard(written, [current], []):
            return None
        if body is None or body == current:
            self.parts.append(render.EDIT_NOT_FOUND)
            return None
        return body

    # --- D4 the review of a submitted work ----------------------------------------------------

    def _review(self, submission_id: str) -> bool:
        """Check the work by the rubric of its assignment and save a `feedback` draft.

        The server finds the assignment and decides the points; the model only writes a short
        comment over the server's findings. False (with the server's text added) when the
        assignment was not found.
        """
        work = self.deps.submissions.get(submission_id=submission_id, teacher_id=self.teacher_id)
        hits = self._search(
            self.plan.search or self.question, empty_text=render.REVIEW_NEEDS_ASSIGNMENT
        )
        if hits is None:
            return False
        try:
            base = base_document(hits, self.deps.materials.document_sections)
        except SourceUnavailable:
            self.parts.append(render.MATERIALS_UNAVAILABLE)
            return False
        requirements = find_requirements(hits, base)
        task, criteria = requirements.task, requirements.criteria
        if task is None or criteria is None:
            self.parts.append(render.REVIEW_NEEDS_ASSIGNMENT)
            return False
        # The review does not quote the format, but it waits for the teacher's choice (D5):
        # the work stays pending, so the reply to the question continues this review.
        go_on, _ = self._format_section(requirements.format, hits)
        if not go_on:
            return True
        try:
            result = check_submission(work.text, criteria)
        except NotSql:
            # The teacher sends the file again: this work is not reviewed later.
            self.deps.conversations.update_state(self.cid, pending_submission_id=None)
            self.parts.append(render.REVIEW_NOT_SQL)
            return True
        if not result.criteria:
            self.parts.append(render.REVIEW_NO_SCALE)
            return True
        comment, note = self._review_comment(work.text, result, [task.text, criteria.text])
        saved = self._tool(
            "review_submission",
            submission_id=submission_id,
            task_anchor=task.anchor,
            criteria_anchor=criteria.anchor,
            group=self.group,
            result=result.model_dump(),
            comment=comment,
        )
        if saved.status != "ok" or saved.draft_id is None:
            self.parts.append(render.tool_problem(saved))
            return True
        self.deps.conversations.update_state(self.cid, pending_submission_id=None)
        draft = self.deps.drafts.get(draft_id=saved.draft_id, teacher_id=self.teacher_id)
        current = draft.current
        course = self._course_by_id(draft.course_id)
        self.parts.append(
            render.draft_saved(
                kind=draft.kind,
                version=current.version,
                course_title=course["title"] if course else draft.course_id,
                group=current.group_id,
                title=current.title,
                body=current.body,
                deadline=current.deadline,
            )
        )
        if note is not None:
            self.parts.append(note)
        if self.plan.publish:
            self.parts.append(render.NOT_PUBLISHABLE)
        self.reply.sources = saved.sources
        self.reply.review = ReviewReply(
            draft_id=draft.id,
            submission_id=submission_id,
            points=result.points,
            maximum=result.maximum,
            criteria=result.criteria,
        )
        return True

    def _review_comment(
        self, work: str, result: ReviewResult, section_texts: Sequence[str]
    ) -> tuple[str | None, str | None]:
        """The model's comment, or None and the server's note when it cannot be used."""
        try:
            written = compose.review_comment(self.llm, work=work, criteria=result.criteria)
        except LLMError as exc:
            self.reply.status = "llm_unavailable"
            return None, render.REVIEW_COMMENT_SKIPPED.format(code=exc.code)
        if compose.states_points(written) or self._ungrounded(written, section_texts, []):
            return None, render.REVIEW_COMMENT_REJECTED
        return written, None
