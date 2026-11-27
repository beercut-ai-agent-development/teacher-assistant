"""HTTP routes, all mounted under `/api`."""

from fastapi import APIRouter

from app.api.routes import auth, chat, demo, drafts, materials, publications, schedule

api_router = APIRouter(prefix="/api")
for module in (auth, chat, schedule, materials, drafts, publications, demo):
    api_router.include_router(module.router)
