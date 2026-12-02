"""The files that start the application: example settings, Dockerfiles, compose files."""

from pathlib import Path

import yaml
from fastapi.testclient import TestClient

from app.api.main import create_app
from app.config import Settings
from tests.helpers import chat, login

ROOT = Path(__file__).resolve().parents[1]


def _env_values(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            name, value = line.split("=", 1)
            values[name.lower()] = value
    return values


def test_env_example_without_a_key_gives_a_working_offline_stand(tmp_path):
    # `cp .env.example .env; docker compose up` must answer, not «Модель не настроена».
    assert _env_values(ROOT / ".env.example")["gigachat_api_key"] == ""
    settings = Settings(_env_file=ROOT / ".env.example", db_path=tmp_path / "example.db")
    assert settings.gigachat_api_key is None
    client = TestClient(create_app(settings))
    reply = chat(client, login(client), "Что у меня сегодня?")
    assert reply["status"] == "ok" and reply["offline"] is True


def test_both_env_examples_name_the_same_settings():
    local = _env_values(ROOT / ".env.example")
    server = _env_values(ROOT / "deploy" / "server.env.example")
    assert set(local) == set(server)
    assert local["stand_now"] == server["stand_now"] == "2026-12-02T08:00:00+09:00"
    assert server["llm_fallback_offline"] == local["llm_fallback_offline"] == "true"
    assert server["gigachat_api_key"] == server["demo_access_code"] == ""


def _runtime_stage(path: Path) -> list[str]:
    lines = [line.strip() for line in path.read_text().splitlines()]
    start = next(i for i, line in enumerate(lines) if line.startswith("FROM python"))
    kept = [line for line in lines[start:] if line and not line.startswith("#")]
    return [line for line in kept if not (line.startswith("COPY") and "web/dist" in line)]


def test_the_two_dockerfiles_share_one_runtime_stage():
    full = _runtime_stage(ROOT / "Dockerfile")
    prebuilt = _runtime_stage(ROOT / "deploy" / "Dockerfile.prebuilt")
    assert full == prebuilt
    assert "USER app" in full
    assert any(line.startswith("HEALTHCHECK") for line in full)


def test_the_server_compose_file_publishes_nothing_and_joins_the_proxy():
    compose = yaml.safe_load((ROOT / "deploy" / "compose.server.yml").read_text())
    assert compose["name"] == "teacher-assistant"
    app = compose["services"]["app"]
    assert "ports" not in app
    assert app["networks"]["proxy"]["aliases"] == ["teacher-assistant-app"]
    assert app["env_file"] == ".env"
    assert app["volumes"] == ["./data:/app/data"]
    assert app["mem_limit"] == "512m"
    assert app["build"]["dockerfile"] == "deploy/Dockerfile.prebuilt"
    network = compose["networks"]["proxy"]
    assert network["external"] is True
    assert network["name"] == "${PROXY_NETWORK:-chinatradeco-site_default}"


def test_the_local_compose_file_listens_on_localhost_only():
    compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text())
    assert compose["services"]["app"]["ports"] == ["127.0.0.1:8000:8000"]
