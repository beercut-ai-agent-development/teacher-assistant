"""One agent turn: the model fills a plan, the server executes it, the model writes prose.

The planner sees only the teacher's words and the server's state; source texts reach the model
only after the plan is fixed, so they cannot choose an action.

This module holds the runner, the plan, the scope, the tool helpers and the guards; each branch
of the turn is a module of functions that take the turn: `turn_answer`, `turn_creation`,
`turn_editing` and `turn_review`.
"""

import time
from collections.abc import Callable, Sequence
from datetime import date, datetime
from typing import Any

from app.agent import (
    compose,
    formats,
    render,
    turn_answer,
    turn_creation,
    turn_editing,
    turn_review,
)
from app.agent.deps import AgentDeps
from app.agent.grounding import NamedDeadline, deadline_dates, named_deadline, stated_dates
from app.agent.plan import (
    PREVIOUS_LIMIT,
    PlannerContext,
    TurnPlan,
    asks_to_create,
    ground_plan,
    make_plan,
    match_course,
    match_side,
)
from app.agent.prompts import CurrentDraft
from app.agent.reply import (
    TIME_LIMIT_TEXT,
    AgentReply,
    ReplyDraft,
    TraceStep,
    add_draft,
    append_step,
    llm_unavailable_text,
)
from app.agent.tools import (
    ToolContext,
    ToolRegistry,
    ToolResult,
    accessible_courses,
    course_groups,
    resolve_course,
)
from app.clock import TZ, parse_local_datetime
from app.drafts import Draft, DraftNotFound
from app.export.pptx import TemplateName
from app.llm.client import ChatMessage, LLMClient, LLMError, LLMResponse, ToolSpec
from app.sources.materials import Section, SectionHit, SourceRef
from app.sources.schedule import SourceUnavailable

# Continuations of a pending review that may keep the work waiting (an outage, a question).
PENDING_REVIEW_TRIES = 2
# Sections of the server's own lookup for a conflicting submission format: every form of
# «сдать» shares one stem, so sections about submission rank close and five were too few.
# The ten best cover the demo courses (twenty sections); a much larger course may need a
# narrower query.
FORMAT_LOOKUP_LIMIT = 10
# Tools that save or change a draft: the reply names each draft they leave.
DRAFT_TOOLS = frozenset({"save_draft", "update_draft", "review_submission"})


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
        course_id: str | None = None,
    ) -> str | None:
        """Fill `reply` and return the id of the preview the turn prepared, if any.

        `submission_id` is a work attached to this message: the turn reviews it.
        """
        llm = _BudgetedLLM(
            self._llm, timer=self._timer, started=started, budget=self._turn_budget_seconds
        )
        turn = Turn(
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
            turn.execute(text, course_id=course_id)
            turn.remember_course()
            turn.echo_deadline()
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
        reply.text = compose.without_blank_runs("\n\n".join(turn.parts))
        return turn.preview_id


def _lesson_date(lesson: dict[str, Any]) -> date:
    return datetime.strptime(lesson["date"], "%d.%m.%Y").date()


class Turn:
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
        # A course the turn took without the teacher settling it: kept from the previous turn
        # or the best hit's (`_course_of_ambiguous`). The next turn does not keep it.
        self.course_guessed = False
        self.group: str | None = None
        self.draft_sources: list[SourceRef] = []
        self.saved_kinds: set[str] = set()
        self.deadline_in_words: NamedDeadline | None = None  # «до пятницы», resolved
        self.edit_set_aside = False  # the planner's edit of the current draft, for a review

    # --- 4.1 the plan -------------------------------------------------------------------------

    def execute(self, text: str, *, course_id: str | None = None) -> None:
        state = self.deps.conversations.get_state(self.cid)
        pending = state.get("pending_plan")
        if self.submission_id is not None:
            # The attached work waits for its review across a clarification (D4).
            self.deps.conversations.update_state(
                self.cid, pending_submission_id=self.submission_id, pending_submission_tries=None
            )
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
            plan = turn_answer.for_chat(plan, text)
        plan, work_missing = self._review_request(plan, review_id)
        chosen = self._selected_course(plan, course_id, resumed=resumed)
        if chosen is not None:
            plan = plan.model_copy(update={"course": chosen["title"]})
            self.parts.insert(0, render.course_selected(chosen["title"]))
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
        if work_missing:
            return turn_review.without_work(self)
        if review_id is not None:
            # A message without a work continues the review unless it asks for something else;
            # an answer to the review's own question resumes its plan, as the attach turn ran it.
            # «Assignment not found» forgets the work and the message is an ordinary turn; a
            # continuation that keeps it waiting counts, and the second such one releases it.
            if self.submission_id is not None:
                turn_review.review(self, review_id)
                return
            if resumed or not self._other_action():
                parts, course = len(self.parts), self.course
                if turn_review.review(self, review_id) or resumed:
                    self._count_kept_review(answered=resumed, first_part=parts)
                    return
                del self.parts[parts:]
                self.course = course
                self.deps.conversations.update_state(self.cid, pending_plan=None)
            self.release_review()
        if not plan.make and (plan.edit or plan.deadline or plan.publish):
            turn_editing.current_draft_work(self)
        elif plan.make:
            turn_creation.create(self)
        elif plan.schedule != "none" or plan.search:
            turn_answer.answer(self)
        else:
            turn_answer.small_talk(self)

    def _review_request(self, plan: TurnPlan, review_id: str | None) -> tuple[TurnPlan, bool]:
        """«Проверь работу» (`turn_review.asks_review`) is no edit of the current draft.

        The plan to go on with, and whether the turn only tells how to attach a work and its
        criteria: none is attached or waiting, and nothing else is asked.
        """
        waiting = review_id is not None
        if plan.make or plan.schedule != "none":
            return plan, False
        if not turn_review.asks_review(self.question, work_waiting=waiting):
            return plan, False
        # Without a work the reply says the draft's text was not changed: never silently.
        self.edit_set_aside = plan.edit and not waiting and self.current_draft() is not None
        plan = plan.model_copy(update={"edit": False})
        return plan, not (waiting or plan.deadline or plan.publish)

    def release_review(self) -> None:
        """Forget the work waiting for its review and its count of kept continuations."""
        self.deps.conversations.update_state(
            self.cid, pending_submission_id=None, pending_submission_tries=None
        )

    def _count_kept_review(self, *, answered: bool, first_part: int) -> None:
        """Count a continuation that left the work waiting; release it on the second one.

        An answer to the review's question that leads to its next question is progress and is
        not counted. A release never comes with a question: the reply's own parts from
        `first_part` on and the stored question are withdrawn, and the release sentence ends it.
        """
        state = self.deps.conversations.get_state(self.cid)
        if state.get("pending_submission_id") is None:
            return  # the review finished or gave the work up
        asked = state.get("pending_plan") is not None
        if asked and answered:
            return
        tries = state.get("pending_submission_tries", 0) + 1
        if tries < PENDING_REVIEW_TRIES:
            self.deps.conversations.update_state(self.cid, pending_submission_tries=tries)
            return
        self.release_review()
        if asked:
            self.deps.conversations.update_state(self.cid, pending_plan=None)
            del self.parts[first_part:]
            self.reply.sources = []
        self.parts.append(render.REVIEW_RELEASED)

    def show_saved(self, draft_id: str) -> Draft:
        """Read a saved draft back and add the server's account of it to the reply.

        The draft is read back because the tool may have defaulted or ignored the deadline.
        """
        draft = self.deps.drafts.get(draft_id=draft_id, teacher_id=self.teacher_id)
        current = draft.current
        course = self.course_by_id(draft.course_id)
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
        return draft

    def _other_action(self) -> bool:
        plan = self.plan
        return bool(
            plan.make or plan.edit or plan.deadline or plan.publish or plan.schedule != "none"
        )

    def _selected_course(
        self, plan: TurnPlan, course_id: str | None, *, resumed: bool
    ) -> dict[str, str] | None:
        """The course chosen in the client, if it answers «какой курс?» for this turn.

        The teacher's words win: a course named in the message or in the answer to a
        clarification, or a group of another course, keeps the selection out. A turn that needs
        no course (an edit of the current draft, small talk) does not take it either.
        """
        chosen = None if course_id is None or resumed else self.course_by_id(course_id)
        if chosen is None or plan.course:
            return None
        editing = not plan.make and (plan.edit or plan.deadline or plan.publish)
        if editing or not (plan.make or plan.schedule != "none" or plan.search):
            return None
        groups = self.groups[chosen["id"]]
        if plan.group and plan.group.casefold() not in (g.casefold() for g in groups):
            return None
        return chosen

    def _resumed(self, pending: dict[str, Any], text: str) -> TurnPlan | None:
        if "conflict" in pending:
            # The question of D5: the reply chooses one of two format sections.
            side = match_side(text, pending["formats"])
            if side is None:
                return None
            anchors = pending["conflict"]
            formats.store_choice(self.deps.conversations, self.cid, anchors, anchors[side])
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
            self.unavailable(exc)
            return None
        return ground_plan(plan, [text, *previous[-PREVIOUS_LIMIT:]])

    def _only_what_was_asked(self, plan: TurnPlan, text: str) -> TurnPlan:
        """A repeated request to create the current draft's kind is about that draft (3.5).

        The model repeats an old `make` when the teacher only sets a deadline, publishes or
        edits; a kind the current draft is not of, or no draft at all, keeps `make`.
        """
        draft = self.current_draft()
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
        # Words in an announcement («занятия отменены до пятницы») are never its deadline.
        announcement = "announcement" in plan.make and "assignment" not in plan.make
        named = None if announcement else named_deadline(self.question, self.today)
        if named is not None:
            return self._named_deadline(plan, stated, named)
        if stated.astimezone(TZ).date() in stated_dates(self.question, self.today):
            return plan
        plan = plan.model_copy(update={"deadline": ""})
        draft = self.current_draft()
        if draft is not None and draft.current.deadline == stated:
            return plan  # the current draft's own deadline, echoed from the context
        # `Agent.handle` has already stored the current message: it is the last one.
        earlier = self.deps.conversations.user_texts(self.cid)[:-1]
        named_before = any(
            stated.astimezone(TZ).date() in deadline_dates(t, self.today) for t in earlier
        )
        self.parts.append(
            render.DEADLINE_EARLIER if named_before else render.DEADLINE_NOTICES["deadline_ignored"]
        )
        return plan if self._has_action(plan) else None

    def _named_deadline(
        self, plan: TurnPlan, stated: datetime, named: NamedDeadline
    ) -> TurnPlan | None:
        """The deadline the teacher named in words wins over the planner's date.

        The planner's time is kept on the named date when the words name no time: the tool then
        sets 23:59 with its notice. A deadline in the past is not saved.
        """
        if named.at <= self.deps.clock.now():
            self.parts.append(render.deadline_in_past(named.at))
            plan = plan.model_copy(update={"deadline": ""})
            return plan if self._has_action(plan) else None
        local = stated.astimezone(TZ)
        if local.date() != named.at.date() or (named.time_stated and local != named.at):
            plan = plan.model_copy(update={"deadline": f"{named.at:%d.%m.%Y %H:%M}"})
        self.deadline_in_words = named
        return plan

    def echo_deadline(self) -> None:
        """How the server read a deadline named relative to today, or a date without a year
        that falls in a later year; told after the tools, from the deadline a draft of this
        turn was saved with."""
        named = self.deadline_in_words
        if named is None or not (named.relative or named.next_year):
            return
        for item in self.reply.drafts:
            draft = self.deps.drafts.get(draft_id=item.id, teacher_id=self.teacher_id)
            saved = draft.current.deadline
            if saved is not None and saved.astimezone(TZ).date() == named.at.date():
                self.parts.append(
                    render.deadline_named(saved, named.phrase, same_weekday=named.same_weekday)
                    if named.relative
                    else render.deadline_year(saved, named.phrase)
                )
                return

    @staticmethod
    def _has_action(plan: TurnPlan) -> bool:
        has_action = plan.make or plan.edit or plan.publish or plan.schedule != "none"
        return bool(has_action or plan.search)

    def current_draft(self) -> Draft | None:
        draft_id = self.deps.conversations.get_state(self.cid).get("last_draft_id")
        if draft_id is None:
            return None
        try:
            return self.deps.drafts.get(draft_id=draft_id, teacher_id=self.teacher_id)
        except DraftNotFound:
            return None

    def _planner_draft(self) -> CurrentDraft | None:
        draft = self.current_draft()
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

    def tool(self, name: str, **arguments: Any) -> ToolResult:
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
            if name in DRAFT_TOOLS and result.status == "ok":
                draft = self.deps.drafts.get(draft_id=result.draft_id, teacher_id=self.teacher_id)
                add_draft(
                    self.reply,
                    ReplyDraft(
                        id=draft.id,
                        kind=draft.kind.value,
                        title=draft.current.title,
                        version=draft.current.version,
                    ),
                )
        return result

    def _course_id(self) -> str | None:
        return None if self.course is None else self.course["id"]

    def course_by_id(self, course_id: str) -> dict[str, str] | None:
        return next((c for c in self.courses if c["id"] == course_id), None)

    def schedule(self, period: str, *, infer_course: bool, day: date | None = None) -> ToolResult:
        """The lessons of the period (of the `day` for period «day») in the turn's scope."""
        result = self.tool(
            "get_schedule",
            period=period,
            course=self._course_id(),
            group=self.group,
            day=None if day is None else f"{day:%d.%m.%Y}",
        )
        course_ids = {lesson["course_id"] for lesson in result.data.get("lessons", [])}
        if infer_course and self.course is None and len(course_ids) == 1:
            self.course = self.course_by_id(course_ids.pop())
        return result

    def search(
        self,
        query: str,
        *,
        empty_text: str | None = None,
        allow_empty: bool = False,
        ask_course: bool = True,
        keep_course: bool = False,
        any_course: bool = False,
    ) -> tuple[list[SectionHit] | None, str]:
        """The hits of the search (None when a server text ends the turn) and the tool's status.

        `empty_text` replaces the server's text for a search that found nothing; "" adds none.
        With `allow_empty` such a search gives no hits and no text, and the turn goes on.
        Hits in several courses ask the teacher for the course, unless `keep_course` takes the
        course of the conversation or `any_course` (the course does not change the answer) the
        best hit's; without `ask_course` they give no hits and no question, and the turn goes on.
        """
        result = self.tool("search_course", query=query, course=self._course_id())
        if result.status == "needs_clarification" and not ask_course:
            return [], result.status
        if result.status == "needs_clarification":
            course = self._course_of_ambiguous(
                result.data, keep_course=keep_course, any_course=any_course
            )
            if course is None:
                self.ask_course(result.data["courses"])
                return None, result.status
            self.course = course
            result = self.tool("search_course", query=query, course=course["id"])
        if result.status == "empty" and allow_empty:
            return [], result.status
        if result.status == "empty":
            course_title = None if self.course is None else self.course["title"]
            text = render.materials_empty(query, course_title) if empty_text is None else empty_text
            if text:
                self.parts.append(text)
            return None, result.status
        if result.status != "ok":
            self.parts.append(render.tool_problem(result))
            return None, result.status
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
            self.course = self.course_by_id(hits[0].course_id)
        return hits, result.status

    def _course_of_ambiguous(
        self, data: dict[str, Any], *, keep_course: bool, any_course: bool
    ) -> dict[str, str] | None:
        """The course a search with hits in several courses goes on with, said in the reply."""
        offered = [c["id"] for c in data["courses"]]
        kept = self.deps.conversations.get_state(self.cid).get("last_course_id")
        if keep_course and kept in offered and (course := self.course_by_id(kept)) is not None:
            # Said in the reply and kept for the next follow-up too.
            self.parts.append(render.course_kept(course["title"]))
            return course
        best = data.get("best_course")
        if any_course and (course := self.course_by_id(best if best in offered else offered[0])):
            self.parts.append(render.course_taken(course["title"]))
            self.course_guessed = True
            return course
        return None

    def remember_course(self) -> None:
        """Keep for the next turn the course this turn settled: named, chosen in the client,
        given as the answer to «какой курс?», implied by a group, the only one a search found,
        or the one a follow-up kept. A turn that settles none (or only guesses one) forgets it;
        a failed turn settles nothing and leaves it."""
        if self.course is None and self.reply.status == "llm_unavailable":
            return
        settled = None if self.course is None or self.course_guessed else self.course["id"]
        self.deps.conversations.update_state(self.cid, last_course_id=settled)

    def ask_course(self, courses: Sequence[dict[str, str]]) -> None:
        pending = {
            "plan": self.plan.model_dump(),
            "text": self.question,
            "courses": [c["id"] for c in courses],
        }
        self.deps.conversations.update_state(self.cid, pending_plan=pending)
        self.parts.append(render.clarify_course(courses))

    # --- D5 conflicting submission formats ----------------------------------------------------

    def settle_formats(self, sections: Sequence[Section | SectionHit]) -> formats.Settled | None:
        """The teacher's choices for the format conflicts these sections take part in (D5).

        None when the turn stops: a pair without a choice asks the teacher (no model request,
        nothing created), or the materials failed. The server's lookup goes to the store, not
        through a tool, so the trace keeps its steps.
        """
        try:
            settled, open_pair = formats.settle(
                sections,
                lambda course_id, query: self.deps.materials.search(
                    course_ids=[course_id], query=query, limit=FORMAT_LOOKUP_LIMIT
                ),
                formats.stored_choices(self.deps.conversations, self.cid),
                self.deps.materials.get_section,
            )
        except SourceUnavailable:
            self.parts.append(render.MATERIALS_UNAVAILABLE)
            return None
        if open_pair is None:
            return settled
        plan = self.plan
        if self.course is not None:
            plan = plan.model_copy(update={"course": self.course["title"]})
        pending = formats.pending_plan(plan.model_dump(), self.question, open_pair)
        self.deps.conversations.update_state(self.cid, pending_plan=pending)
        self.parts.append(render.format_conflict(*open_pair))
        self.reply.sources = [section.ref() for section in open_pair]
        return None

    def publish(self) -> None:
        result = self.tool("prepare_publication")
        if result.status == "ok":
            self.preview_id = result.preview_id
        else:
            self.parts.append(render.tool_problem(result))

    # --- model texts and their guards ---------------------------------------------------------

    def unavailable(self, exc: LLMError) -> None:
        self.reply.status = "llm_unavailable"
        self.parts.append(llm_unavailable_text(exc.code))

    def ungrounded(
        self, text: str, section_texts: Sequence[str], lessons: Sequence[dict[str, Any]]
    ) -> set[date]:
        allowed = [*self.deps.conversations.user_texts(self.cid), *section_texts]
        extra = {_lesson_date(lesson) for lesson in lessons}
        return compose.ungrounded_dates(text, allowed, self.today, extra)

    def date_guard(
        self, text: str, section_texts: Sequence[str], lessons: Sequence[dict[str, Any]]
    ) -> bool:
        """True (and the server's notice added) if the model wrote a date no source states."""
        dates = self.ungrounded(text, section_texts, lessons)
        if dates:
            listed = ", ".join(day.strftime("%d.%m.%Y") for day in sorted(dates))
            self.parts.append(render.DATE_GUARD_DRAFT.format(dates=listed))
        return bool(dates)
