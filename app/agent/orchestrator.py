"""The agent: a deterministic confirmation path plus a bounded tool-calling loop."""

import json
import logging
import re
import time
from collections.abc import Callable
from typing import Any, Literal

from pydantic import BaseModel

from app.access import AccessDenied
from app.agent.deps import AgentDeps
from app.agent.intents import detect_confirmation, has_publish_intent, is_explicit_confirmation
from app.agent.prompts import AwaitedPreview, CurrentDraft, WorkingContext, build_system_prompt
from app.agent.tools import (
    AUDIT_STATUS,
    ToolContext,
    ToolRegistry,
    ToolResult,
    accessible_courses,
    wrap_untrusted,
)
from app.clock import TZ
from app.drafts import DraftKind, DraftNotFound
from app.ids import new_id
from app.llm.client import ChatMessage, LLMClient, LLMError
from app.llm.toolcalling import ToolCallingStrategy
from app.publication import PreviewStatus, Publication, PublicationError, PublicationPreview
from app.sources.materials import SourceRef

logger = logging.getLogger("app.agent")

_TOOL_NAME_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_KIND_LABELS = {DraftKind.ASSIGNMENT: "задание", DraftKind.ANNOUNCEMENT: "объявление"}
_DRAFT_KIND_LABELS = {
    **_KIND_LABELS,
    DraftKind.LESSON_PLAN: "план занятия",
    DraftKind.FEEDBACK: "отзыв",
}

DONE_TEXT = "Готово."
NOT_CONFIGURED_TEXT = "Модель не настроена: задайте ключ GIGACHAT_API_KEY в окружении сервера."
CONFIRMATION_QUESTION = (
    "Ничего не опубликовано. Чтобы опубликовать именно эту версию, ответьте «Подтверждаю». "
    "Чтобы отменить, ответьте «Отмена»."
)
UNAWAITED_CONFIRMATION_TEXT = (
    "Подтверждение не принято: после предпросмотра был другой запрос. "
    "Запросите публикацию заново, чтобы увидеть актуальную версию."
)
# Appended by the server, so the teacher sees what happened to a deadline the model sent.
DEADLINE_NOTICES = {
    "deadline_time_defaulted": "Время срока в вашем сообщении не найдено, поэтому поставлено "
    "23:59. Проверьте срок.",
    "deadline_ignored": "Срок не найден в ваших сообщениях и источниках, поэтому не сохранён. "
    "Укажите его явно, например: 06.12.2026 18:00.",
}
TIME_LIMIT_TEXT = (
    "Запрос занял слишком много времени и остановлен. "
    "Сохранённые черновики на месте, повторите запрос."
)
STEP_LIMIT_TEXT = (
    "Не удалось завершить запрос за отведённое число шагов. "
    "Уточните запрос или разбейте его на части."
)


class TraceStep(BaseModel):
    tool: str
    status: str
    detail_code: str | None = None
    sources: list[SourceRef] = []


class AgentReply(BaseModel):
    conversation_id: str
    request_id: str
    trace_id: str
    status: Literal["ok", "llm_unavailable", "step_limit", "time_limit"] = "ok"
    text: str
    trace: list[TraceStep] = []
    sources: list[SourceRef] = []  # de-duplicated by anchor, first-seen order
    draft_id: str | None = None
    preview: PublicationPreview | None = None
    publication: Publication | None = None


def _llm_unavailable_text(code: str) -> str:
    if code == "not_configured":
        return NOT_CONFIGURED_TEXT
    return (
        f"Модель сейчас недоступна ({code}). "
        "Данные и черновики сохранены, повторите запрос чуть позже."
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
    kind = _KIND_LABELS.get(publication.kind, str(publication.kind))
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
        strategy: ToolCallingStrategy,
        registry: ToolRegistry,
        max_steps: int = 6,
        turn_budget_seconds: float = 90.0,
        timer: Callable[[], float] = time.monotonic,
    ) -> None:
        self._llm = llm
        self._strategy = strategy
        self._registry = registry
        self._max_steps = max_steps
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
    ) -> AgentReply:
        started = self._timer()
        trace_id = new_id("trc")
        deps.conversations.append(conversation_id, "user", text)
        reply = AgentReply(
            conversation_id=conversation_id, request_id=request_id, trace_id=trace_id, text=""
        )
        decision = detect_confirmation(text)
        state = deps.conversations.get_state(conversation_id)
        # Only a preview the conversation is waiting on can be confirmed or cancelled here.
        preview_id = state.get("awaiting_preview_id")
        if decision is not None and preview_id is not None:
            self._resolve_preview(deps, teacher_id, reply, decision, preview_id)
        elif not (
            is_explicit_confirmation(text)
            and self._answer_unawaited_confirmation(
                deps, teacher_id, reply, state.get("last_preview_id")
            )
        ):
            self._run_loop(deps, teacher_id, reply, text, started)
        deps.conversations.append(conversation_id, "assistant", reply.text)
        logger.info(
            "turn request_id=%s status=%s steps=%d elapsed=%.2fs",
            request_id,
            reply.status,
            len(reply.trace),
            self._timer() - started,
        )
        return reply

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
        _append_step(reply, TraceStep(tool=tool, status=status, detail_code=detail_code))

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

    # --- model loop ---------------------------------------------------------------------------

    def _run_loop(
        self, deps: AgentDeps, teacher_id: str, reply: AgentReply, text: str, started: float
    ) -> None:
        courses = [(c["id"], c["title"]) for c in accessible_courses(deps, teacher_id)]
        context = _working_context(deps, teacher_id, reply.conversation_id, dict(courses))
        messages = [
            ChatMessage(
                role="system", content=build_system_prompt(deps.clock.now(), courses, context)
            ),
            *deps.conversations.history(reply.conversation_id),
        ]
        tools = self._registry.specs(publish_intent=has_publish_intent(text))
        ctx = ToolContext(
            deps=deps,
            teacher_id=teacher_id,
            conversation_id=reply.conversation_id,
            request_id=reply.request_id,
            trace_id=reply.trace_id,
            user_text=text,
        )
        preview_id: str | None = None
        previous_call: tuple[str, str] | None = None
        final_text: str | None = None
        for _ in range(self._max_steps):
            if self._timer() - started >= self._turn_budget_seconds:
                reply.status = "time_limit"
                reply.text = TIME_LIMIT_TEXT
                break
            try:
                response = self._strategy.step(self._llm, messages, tools)
            except LLMError as exc:
                reply.status = "llm_unavailable"
                reply.text = _llm_unavailable_text(exc.code)
                break
            if not response.tool_calls:
                final_text = response.content or ""
                break
            call = response.tool_calls[0]
            signature = (call.name, json.dumps(call.arguments, sort_keys=True, ensure_ascii=False))
            if signature == previous_call:
                reply.status = "step_limit"
                reply.text = STEP_LIMIT_TEXT
                break
            previous_call = signature
            result = self._registry.execute(ctx, call.name, call.arguments)
            messages.append(
                ChatMessage(role="assistant", content=response.content or "", tool_calls=[call])
            )
            messages.append(
                ChatMessage(
                    role="tool",
                    tool_call_id=call.id,
                    name=call.name,
                    content=wrap_untrusted(_tool_payload(result)),
                )
            )
            self._collect(reply, call.name, result)
            preview_id = result.preview_id or preview_id
        else:
            reply.status = "step_limit"
            reply.text = STEP_LIMIT_TEXT
        if final_text is not None:
            reply.text = final_text or DONE_TEXT
        codes = {step.detail_code for step in reply.trace}
        notices = [text for code, text in DEADLINE_NOTICES.items() if code in codes]
        if notices:
            reply.text = "\n\n".join([reply.text, *notices])
        # A turn without a new preview withdraws the pending confirmation question.
        deps.conversations.update_state(reply.conversation_id, awaiting_preview_id=preview_id)
        if preview_id is not None:
            reply.preview = deps.publication.get_preview(
                preview_id=preview_id, teacher_id=teacher_id
            )
            reply.text = f"{reply.text}\n\n{_preview_block(reply.preview)}"

    @staticmethod
    def _collect(reply: AgentReply, name: str, result: ToolResult) -> None:
        tool = name if _TOOL_NAME_RE.fullmatch(name) else "unknown"
        _append_step(
            reply,
            TraceStep(
                tool=tool,
                status=result.status,
                detail_code=result.detail_code,
                sources=result.sources,
            ),
        )
        seen = {source.anchor for source in reply.sources}
        for source in result.sources:
            if source.anchor not in seen:
                seen.add(source.anchor)
                reply.sources.append(source)
        if result.draft_id is not None:
            reply.draft_id = result.draft_id


def _append_step(reply: AgentReply, step: TraceStep) -> None:
    """Add a step to the trace and log it: identifiers and codes only, never texts."""
    reply.trace.append(step)
    logger.info(
        "tool request_id=%s tool=%s status=%s detail=%s",
        reply.request_id,
        step.tool,
        step.status,
        step.detail_code,
    )


def _working_context(
    deps: AgentDeps, teacher_id: str, conversation_id: str, course_titles: dict[str, str]
) -> WorkingContext:
    """The conversation's current draft and awaited preview, if they still exist."""
    state = deps.conversations.get_state(conversation_id)
    draft: CurrentDraft | None = None
    if (draft_id := state.get("last_draft_id")) is not None:
        try:
            found = deps.drafts.get(draft_id=draft_id, teacher_id=teacher_id)
        except DraftNotFound:
            found = None
        if found is not None:
            current = found.current
            draft = CurrentDraft(
                id=found.id,
                kind=_DRAFT_KIND_LABELS[found.kind],
                course=course_titles.get(found.course_id, found.course_id),
                group=current.group_id,
                version=current.version,
                title=current.title,
                deadline=None if current.deadline is None else current.deadline.astimezone(TZ),
            )
    preview: AwaitedPreview | None = None
    if (preview_id := state.get("awaiting_preview_id")) is not None:
        try:
            awaited = deps.publication.get_preview(preview_id=preview_id, teacher_id=teacher_id)
        except PublicationError:
            awaited = None
        if awaited is not None:
            preview = AwaitedPreview(id=awaited.id, version=awaited.version)
    return WorkingContext(draft=draft, preview=preview)


def _tool_payload(result: ToolResult) -> str:
    payload: dict[str, Any] = {
        "status": result.status,
        "detail_code": result.detail_code,
        "data": result.data,
    }
    return json.dumps(payload, ensure_ascii=False)
