"""The agent: a deterministic confirmation path, and a planned turn for everything else."""

import logging
import time
from collections.abc import Callable
from typing import Literal

from app.access import AccessDenied
from app.agent import render, turn_review
from app.agent.deps import AgentDeps
from app.agent.intents import detect_confirmation, is_explicit_confirmation
from app.agent.reply import AgentReply, TraceStep, append_step
from app.agent.tools import AUDIT_STATUS, ToolRegistry, ToolResult
from app.agent.turn import TurnRunner
from app.clock import TZ
from app.export.pptx import TemplateName
from app.ids import new_id
from app.llm.client import LLMClient
from app.publication import PreviewStatus, Publication, PublicationError, PublicationPreview

logger = logging.getLogger("app.agent")

CONFIRMATION_QUESTION = (
    "Ничего не опубликовано. Чтобы опубликовать именно эту версию, ответьте «Подтверждаю». "
    "Чтобы отменить, ответьте «Отмена»."
)
UNAWAITED_CONFIRMATION_TEXT = (
    "Подтверждение не принято: после предпросмотра был другой запрос. "
    "Запросите публикацию заново, чтобы увидеть актуальную версию."
)


def _preview_block(preview: PublicationPreview) -> str:
    """What will be published, written by the server rather than the model."""
    deadline = (
        "без срока"
        if preview.deadline is None
        else f"{preview.deadline.astimezone(TZ):%d.%m.%Y %H:%M}"
    )
    return (
        "Предпросмотр публикации:\n"
        f"Курс: {preview.course_title}\n"
        f"Группа: {preview.group_id}\n"
        f"Заголовок: {preview.title}\n"
        f"Срок: {deadline}\n"
        f"Текст:\n{preview.body}\n\n"
        f"{CONFIRMATION_QUESTION}"
    )


def _published_text(publication: Publication, course_title: str) -> str:
    kind = render.KIND_NAMES[publication.kind]
    text = (
        f"Опубликовано. Запись {publication.id}: {kind} для группы {publication.group_id}, "
        f"курс «{course_title}»."
    )
    if publication.deadline is not None:
        text += f" Срок: {publication.deadline.astimezone(TZ):%d.%m.%Y %H:%M}."
    return text


class Agent:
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
        # A monotonic timer measures how long the turn runs; it is not wall-clock time.
        self._timer = timer

    def handle(
        self,
        *,
        deps: AgentDeps,
        teacher_id: str,
        conversation_id: str,
        text: str,
        request_id: str,
        presentation_template: TemplateName = "sage",
        submission_id: str | None = None,
        course_id: str | None = None,
    ) -> AgentReply:
        """One turn; `submission_id` attaches a work to review.

        Another teacher's work raises `SubmissionNotFound` before anything is stored, exactly
        like a missing one.
        """
        stored = text
        if submission_id is not None:
            deps.submissions.get(submission_id=submission_id, teacher_id=teacher_id)
        elif (pasted := turn_review.pasted_work(text)) is not None:
            # A work pasted after the request is saved like an attached one. The conversation
            # keeps the request and a note of the work, never its text: it reaches no prompt.
            text, work = pasted
            stored = f"{text}\n{turn_review.pasted_work_note(work)}"
            submission_id = deps.submissions.create(
                teacher_id=teacher_id, name=turn_review.PASTED_WORK_NAME, text=work
            ).id
        started = self._timer()
        trace_id = new_id("trc")
        deps.conversations.append(conversation_id, "user", stored)
        reply = AgentReply(
            conversation_id=conversation_id, request_id=request_id, trace_id=trace_id, text=""
        )
        llm_calls = 0
        decision = detect_confirmation(text)
        state = deps.conversations.get_state(conversation_id)
        # Only a preview the conversation is waiting on can be confirmed or cancelled here.
        preview_id = state.get("awaiting_preview_id")
        if decision is not None and preview_id is not None:
            self._resolve_preview(deps, teacher_id, reply, decision, preview_id)
            answered_without_model = True
        else:
            answered_without_model = is_explicit_confirmation(
                text
            ) and self._answer_unawaited_confirmation(
                deps, teacher_id, reply, state.get("last_preview_id")
            )
        if answered_without_model:
            # Like any new turn, this one withdraws a clarifying question that was pending. A
            # pending review stays, and a work attached here waits for its review.
            kept = (
                {}
                if submission_id is None
                else {"pending_submission_id": submission_id, "pending_submission_tries": None}
            )
            deps.conversations.update_state(conversation_id, pending_plan=None, **kept)
        else:
            # A fresh runner per turn: it counts this turn's model requests.
            runner = TurnRunner(
                llm=self._llm,
                registry=self._registry,
                constrained=self._constrained,
                turn_budget_seconds=self._turn_budget_seconds,
                timer=self._timer,
            )
            new_preview_id = runner.run(
                deps=deps,
                teacher_id=teacher_id,
                reply=reply,
                text=text,
                started=started,
                presentation_template=presentation_template,
                submission_id=submission_id,
                course_id=course_id,
            )
            llm_calls = runner.llm_calls
            self._finish_turn(deps, teacher_id, reply, new_preview_id)
        deps.conversations.append(conversation_id, "assistant", reply.text)
        logger.info(
            "turn request_id=%s status=%s steps=%d llm_calls=%d elapsed=%.2fs",
            request_id,
            reply.status,
            len(reply.trace),
            llm_calls,
            self._timer() - started,
        )
        return reply

    @staticmethod
    def _finish_turn(
        deps: AgentDeps, teacher_id: str, reply: AgentReply, preview_id: str | None
    ) -> None:
        codes = {step.detail_code for step in reply.trace}
        notices = [text for code, text in render.DEADLINE_NOTICES.items() if code in codes]
        # A turn without a new preview withdraws the pending confirmation question.
        deps.conversations.update_state(reply.conversation_id, awaiting_preview_id=preview_id)
        block = None
        if preview_id is not None:
            reply.preview = deps.publication.get_preview(
                preview_id=preview_id, teacher_id=teacher_id
            )
            block = _preview_block(reply.preview)
        reply.text = "\n\n".join(part for part in (reply.text, *notices, block) if part)

    # --- deterministic confirmation path: the model is never consulted -----------------------

    def _resolve_preview(
        self,
        deps: AgentDeps,
        teacher_id: str,
        reply: AgentReply,
        decision: Literal["confirm", "cancel"],
        preview_id: str,
    ) -> None:
        if decision == "confirm":
            tool = "confirm_publication"
            status, detail_code = self._confirm(deps, teacher_id, reply, preview_id)
        else:
            tool = "cancel_publication"
            status, detail_code = self._cancel(deps, teacher_id, reply, preview_id)
        self._record(deps, teacher_id, reply, tool, status, detail_code)

    def _answer_unawaited_confirmation(
        self, deps: AgentDeps, teacher_id: str, reply: AgentReply, preview_id: str | None
    ) -> bool:
        """Answer an explicit confirmation of an earlier, no longer awaited preview.

        Returns False if the conversation has no such preview, so the message goes to the model.
        """
        if preview_id is None:
            return False
        try:
            preview = deps.publication.get_preview(preview_id=preview_id, teacher_id=teacher_id)
        except PublicationError:
            return False
        if preview.status == PreviewStatus.PENDING:
            # Another request came after the preview: it is not confirmed blindly.
            reply.draft_id = preview.draft_id
            reply.text = UNAWAITED_CONFIRMATION_TEXT
            status, detail_code = "invalid", "confirmation_not_awaited"
        else:
            # A confirmed, cancelled or stale preview: `confirm` publishes nothing for it and
            # reports the existing record or the stale version.
            status, detail_code = self._confirm(deps, teacher_id, reply, preview_id)
        self._record(deps, teacher_id, reply, "confirm_publication", status, detail_code)
        return True

    @staticmethod
    def _record(
        deps: AgentDeps,
        teacher_id: str,
        reply: AgentReply,
        tool: str,
        status: str,
        detail_code: str | None,
    ) -> None:
        deps.audit.record(
            request_id=reply.request_id,
            trace_id=reply.trace_id,
            teacher_id=teacher_id,
            tool=tool,
            status=AUDIT_STATUS[status],
            detail_code=detail_code,
        )
        append_step(reply, TraceStep(tool=tool, status=status, detail_code=detail_code))

    @staticmethod
    def _confirm(
        deps: AgentDeps, teacher_id: str, reply: AgentReply, preview_id: str
    ) -> tuple[str, str | None]:
        try:
            result = deps.publication.confirm(preview_id=preview_id, teacher_id=teacher_id)
        except PublicationError as exc:
            if exc.code == "stale_confirmation":
                reply.draft_id = exc.details.get("draft_id")
                reply.text = (
                    "Ничего не опубликовано: подтверждение относится к устаревшей версии. "
                    "Текст менялся или публикация была отменена. Проверьте актуальную версию "
                    f"(версия {exc.details.get('current_version')}) и запросите публикацию "
                    "заново."
                )
            elif exc.code == "deadline_in_past":
                problem = render.tool_problem(ToolResult(status="invalid", detail_code=exc.code))
                reply.text = f"Ничего не опубликовано. {problem}"
            else:
                reply.text = f"Ничего не опубликовано: публикация невозможна ({exc.code})."
            return "invalid", exc.code
        except AccessDenied as exc:
            reply.text = f"Ничего не опубликовано: нет прав на публикацию ({exc.code})."
            return "denied", exc.code
        publication = result.publication
        reply.publication = publication
        reply.draft_id = publication.draft_id
        if not result.created:
            reply.text = (
                f"Эта версия уже опубликована, дубликат не создан. Запись {publication.id}."
            )
            return "ok", "already_published"
        preview = deps.publication.get_preview(preview_id=preview_id, teacher_id=teacher_id)
        reply.text = _published_text(publication, preview.course_title)
        return "ok", None

    @staticmethod
    def _cancel(
        deps: AgentDeps, teacher_id: str, reply: AgentReply, preview_id: str
    ) -> tuple[str, str | None]:
        try:
            preview = deps.publication.cancel(preview_id=preview_id, teacher_id=teacher_id)
        except PublicationError as exc:
            if exc.code == "already_published":
                reply.text = (
                    "Эта версия уже опубликована, отменить публикацию нельзя. "
                    f"Запись {exc.details.get('publication_id')}."
                )
            else:
                reply.text = f"Не удалось отменить публикацию ({exc.code})."
            return "invalid", exc.code
        reply.draft_id = preview.draft_id
        reply.text = "Публикация отменена. Черновик сохранён, в журнал ничего не добавлено."
        return "ok", None
