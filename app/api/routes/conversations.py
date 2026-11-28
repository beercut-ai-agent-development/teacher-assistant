"""The teacher's conversations with the agent, for the clients' history view."""

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.errors import ApiError
from app.api.schemas import ConversationsResponse, MessagesResponse

router = APIRouter()


@router.get("/conversations")
def list_conversations(deps: Deps, teacher_id: TeacherId) -> ConversationsResponse:
    return ConversationsResponse(conversations=deps.conversations.list(teacher_id))


@router.get("/conversations/{conversation_id}/messages")
def list_messages(conversation_id: str, deps: Deps, teacher_id: TeacherId) -> MessagesResponse:
    # Another teacher's conversation answers exactly like a missing one.
    if not deps.conversations.exists(conversation_id, teacher_id):
        raise ApiError(404, "conversation_not_found")
    return MessagesResponse(messages=deps.conversations.messages(conversation_id))
