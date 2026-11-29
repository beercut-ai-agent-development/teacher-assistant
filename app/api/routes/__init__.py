"""HTTP routes, all mounted under `/api`."""

from fastapi import APIRouter

from app.api.routes import (
    auth,
    chat,
    conversations,
    demo,
    drafts,
    files,
    materials,
    model,
    publications,
    schedule,
    submissions,
)

api_router = APIRouter(prefix="/api")
for module in (
    auth,
    chat,
    conversations,
    schedule,
    materials,
    drafts,
    publications,
    submissions,
    files,
    model,
    demo,
):
    api_router.include_router(module.router)
