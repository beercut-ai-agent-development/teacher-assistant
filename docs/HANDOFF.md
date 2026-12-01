# Передача работы: ветка `feat/delivery`

Поставка: один Docker-образ отдаёт API и собранный веб-клиент, скрипт выката на стенд, CI.
Ветка основана на веб-клиенте и бэкенде; сливать её в `main` первой из трёх (`feat/delivery` →
`feat/web-app` → `feat/mobile`).

## Сделано

- `Dockerfile` (две стадии: сборка `web/`, затем Python), процесс не от root, `HEALTHCHECK` на `/api/health`.
- FastAPI отдаёт `web/dist` с того же адреса, что и `/api/*` (`app/api/web.py`, настройка `WEB_DIST`);
  неизвестные `/api/*` отвечают JSON, обход каталогов закрыт.
- `docker compose up` поднимает стенд локально на `127.0.0.1:8000`; без ключа модели работает офлайн-замена.
- `deploy/compose.server.yml`, `deploy/Dockerfile.prebuilt`, `deploy/rollout.sh` — выкат на общий сервер
  через прокси другого проекта (подробности и предупреждения — `deploy/README.md`).
- CI: проверки Python, веб-клиента, сборка обоих образов.
- Первый выкат сделан 29.11.2026: https://teacher.94-228-173-231.sslip.io (версия до финальных правок).

## Осталось, по порядку

1. **Доделать второй круг правок скрипта выката** — требования в
   [`docs/handoff/delivery-rollout-fix-2.md`](handoff/delivery-rollout-fix-2.md) (на английском, это точная
   спецификация). Код в основном сделан (коммит `wip(deploy)`, тесты проходят), но не проверен по пунктам;
   `deploy/README.md` мог остаться недописанным.
2. **Ревью `deploy/rollout.sh` вторым человеком до любого запуска.** Скрипт работает от root на сервере с
   чужими боевыми сайтами. В версии `b80ccdc` был цикл, который мог удалить папки в домашнем каталоге root;
   в `wip` он переписан, но никем не проверен. До ревью скрипт не запускать ни из какой ветки (в
   `feat/web-app` лежит старая версия).
3. **Задача 2 плана поставки** (`docs/superpowers/plans/2026-11-29-delivery.md`): полный проход README,
   `docs/JURY.md` (13 сценариев по шагам через веб-клиент), `docs/SUBMISSION.md` (тексты для формы сдачи).
4. PR в `main`, CI зелёный, слить. Закрыть #12.
5. Выкатить финальную версию (после слияния веба): на сервере сначала
   `touch /opt/teacher-assistant/.teacher-assistant` (маркер, без него скрипт откажется), затем
   `deploy/rollout.sh root@94.228.173.231`, затем сбросить демо-набор на экране «Стенд».

## Проверки

```bash
uv run pytest -q && uv run ruff check . && uv run ruff format --check . && bash -n deploy/rollout.sh
```

```bash
deploy/rollout.sh --dry-run root@example.invalid
```
