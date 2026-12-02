"""One dialogue turn with the agent."""

from fastapi import APIRouter, Request

from app.agent.orchestrator import Agent, AgentReply
from app.api.deps import Deps, RequestId, TeacherId
from app.api.errors import ApiError
from app.api.schemas import ChatRequest

router = APIRouter()


@router.post("/chat")
def chat(
    body: ChatRequest, request: Request, deps: Deps, teacher_id: TeacherId, request_id: RequestId
) -> AgentReply:
    if body.course_id is not None:
        deps.access.require_course(teacher_id, body.course_id)
    if body.submission_id is not None:
        # Before a conversation is created: another teacher's work is simply not found.
        deps.submissions.get(submission_id=body.submission_id, teacher_id=teacher_id)
    conversation_id = body.conversation_id
    if conversation_id is None:
        conversation_id = deps.conversations.create(teacher_id)
    # `Agent.handle` trusts the id it gets: a teacher may act only in their own conversation.
    elif not deps.conversations.exists(conversation_id, teacher_id):
        raise ApiError(404, "conversation_not_found")
    agent: Agent = request.app.state.agent
    return agent.handle(
        deps=deps,
        teacher_id=teacher_id,
        conversation_id=conversation_id,
        text=body.text,
        request_id=request_id,
        presentation_template=body.presentation_template,
        submission_id=body.submission_id,
        course_id=body.course_id,
    )
