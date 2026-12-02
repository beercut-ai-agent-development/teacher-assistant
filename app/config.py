"""Application settings loaded from the environment and `.env`."""

from datetime import datetime
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.clock import TZ
from app.db.connection import DEFAULT_BUSY_TIMEOUT_MS


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    db_path: Path = Path("data/app.db")
    # How long a write waits for another request's write lock before answering 503.
    db_busy_timeout_ms: int = Field(default=DEFAULT_BUSY_TIMEOUT_MS, ge=0)
    stand_now: datetime | None = None
    gigachat_base_url: str = "https://contest.ctai.dev/v1"
    gigachat_api_key: SecretStr | None = None
    gigachat_model: str = "ai-sage/GigaChat3-10B-A1.8B"
    # Send strict response schemas for the turn plan, the lesson plan fields and the line edit.
    llm_json_schema: bool = True
    llm_timeout_seconds: float = 30.0
    llm_max_retries: int = 2
    llm_max_tokens: int = 2048
    # Answer every model request with the deterministic offline stand-in instead of the gateway.
    llm_offline: bool = False
    # Try the gateway first and answer with the offline stand-in when it is unreachable.
    llm_fallback_offline: bool = False
    agent_turn_budget_seconds: float = 90.0
    demo_access_code: SecretStr | None = None
    cors_origins: list[str] = ["http://localhost:5173"]
    # Origin of the source links in generated slides; empty writes relative `/api/sources?...`.
    public_base_url: str = ""
    # The built web client served on the same origin; absent, `/` says it is not built.
    web_dist: Path = Path("web/dist")

    @field_validator("stand_now", "gigachat_api_key", "demo_access_code", mode="before")
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("stand_now")
    @classmethod
    def _localize_stand_now(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=TZ)
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
