# Помощник преподавателя вуза

ИИ-агент на базе GigaChat для конкурса по разработке ИИ-агентов, кейс 3. Агент находит занятие в расписании, ищет по материалам курса со ссылками на разделы, готовит план занятия, домашнее задание, объявление и слайды, разбирает сданные работы. Публикует только после явного подтверждения преподавателя.

- Требования и проверочные сценарии: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- Архитектура и принятые решения: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Исследования: [docs/research/](docs/research/)

## Ключ GigaChat

Ключ команды и персональную ссылку не коммитим и не пересылаем вне команды. Ключ кладётся только в локальный файл `.env`, он в `.gitignore`.

## Запуск

Нужен [uv](https://docs.astral.sh/uv/); Python 3.12 он скачает сам.

```bash
uv sync                      # установить зависимости
cp .env.example .env         # заполнить GIGACHAT_API_KEY в .env
uv run uvicorn app.api.main:create_app --factory --reload
uv run pytest -q             # тесты
```

Проверка: `GET http://localhost:8000/api/health`.

Через Docker:

```bash
docker compose up --build
```

## API

Все пути начинаются с `/api`. Интерактивная документация — `GET /docs`. Ответ с ошибкой всегда имеет вид `{"error": {"code", "message", "details"}}`; заголовок `X-Request-ID` возвращается в каждом ответе.

Демо-вход: `POST /api/auth/demo-login` с `{"teacher_id": "teacher-demo"}` (оба курса, право публикации) или `{"teacher_id": "teacher-guest"}` (только «Анализ данных», без права публикации). Если в `.env` задан `DEMO_ACCESS_CODE`, добавьте `"access_code"`. Полученный токен передаётся в заголовке `Authorization: Bearer <token>`; без него доступны только `health` и `auth/demo-login`.

| Метод и путь | Назначение |
|---|---|
| `GET /api/health` | Состояние и время стенда |
| `POST /api/auth/demo-login` | Вход в демо-роль, выдаёт токен |
| `GET /api/me` | Преподаватель и его курсы с группами |
| `POST /api/chat` | Ход диалога; без `conversation_id` создаётся новый диалог |
| `GET /api/schedule?period=today\|tomorrow\|week\|next` | Расписание (фильтры `course_id`, `group_id`) |
| `GET /api/materials` | Список документов доступных курсов |
| `GET /api/materials/{course_id}/{slug}` | Текст документа |
| `PUT /api/materials/{course_id}/{slug}` | Создать или заменить документ (для нового нужен `title`) |
| `GET /api/sources?anchor=` | Раздел источника по якорю |
| `GET /api/drafts`, `GET /api/drafts/{id}` | Черновики |
| `PATCH /api/drafts/{id}` | Правка: `title`, `body`, `group_id`, `deadline` (`null` очищает) |
| `POST /api/drafts/{id}/preview` | Предпросмотр публикации |
| `GET /api/previews/{id}` | Предпросмотр |
| `POST /api/previews/{id}/confirm` | Подтвердить публикацию (повтор не создаёт дубликат) |
| `POST /api/previews/{id}/cancel` | Отменить публикацию |
| `GET /api/publications` | Журнал публикаций стенда |
| `GET /api/audit?limit=` | Журнал аудита (только идентификаторы и статусы) |
| `POST /api/demo/reset` | Сброс демо-набора; все сессии завершаются |
| `POST /api/demo/flags` | Имитация сбоя: `{"schedule_down": true}`, `{"materials_down": true}` |

`GET /api/publications` возвращает публикации курсов, доступных вызывающему преподавателю; `total` считает только их. `GET /api/audit` показывает журнал всего стенда для жюри: в нём только идентификаторы, инструменты, статусы и коды, без текстов.

## Для фронтенда

### Чат и публикация

1. `POST /api/chat` с `{"text": "..."}` начинает диалог; дальше передавайте `conversation_id` из ответа.
2. Если в ответе есть `reply.preview`, агент подготовил предпросмотр. Сервер сам дописывает в `reply.text` блок с курсом, группой, заголовком, сроком и текстом и вопрос о подтверждении. Ничего ещё не опубликовано.
3. Подтвердить можно кнопкой: `POST /api/previews/{reply.preview.id}/confirm`, отменить — `POST /api/previews/{reply.preview.id}/cancel`. То же самое делает фраза в чате: «Подтверждаю» или «Отмена». Модель в этом не участвует.
4. Повторное подтверждение не создаёт дубликат: ответ `created: false` и та же запись.
5. Если после предпросмотра черновик изменился или публикацию отменили, подтверждение вернёт `409 stale_confirmation` (в чате — текст с номером актуальной версии). Нужно запросить публикацию заново.

### Ответ агента (`AgentReply`)

| Поле | Что это |
|---|---|
| `conversation_id`, `request_id`, `trace_id` | Идентификаторы диалога, запроса и трассы |
| `status` | Итог хода, см. ниже |
| `text` | Текст для преподавателя |
| `trace` | Шаги: `tool`, `status`, `detail_code`, `sources` |
| `sources` | Источники хода без повторов: `anchor`, `title`; открываются через `GET /api/sources?anchor=` |
| `draft_id` | Черновик, с которым работал ход |
| `preview` | Предпросмотр, ожидающий подтверждения |
| `publication` | Созданная или найденная запись журнала |

| `status` | Значение |
|---|---|
| `ok` | Ход завершён |
| `llm_unavailable` | Модель недоступна или не настроена; данные и черновики сохранены |
| `step_limit` | Агент не уложился в 6 шагов или повторил тот же вызов |
| `time_limit` | Ход превысил бюджет времени (`AGENT_TURN_BUDGET_SECONDS`, по умолчанию 90 с) |

### Коды ошибок

Ошибка всегда приходит как `{"error": {"code", "message", "details"}}`, `message` — по-русски. Каждый ответ, включая 500, несёт `X-Request-ID` и заголовки CORS.

| HTTP | `code` | Когда |
|---|---|---|
| 401 | `unauthorized` | Нет токена или он недействителен |
| 401 | `invalid_credentials` | Неверный преподаватель или код доступа |
| 403 | `course_forbidden` | Нет доступа к курсу |
| 403 | `publish_forbidden` | Нет права публиковать в курсе |
| 404 | `draft_not_found`, `preview_not_found`, `conversation_not_found`, `document_not_found`, `source_not_found`, `not_found` | Объекта нет или он чужой |
| 405 | `method_not_allowed` | Метод не поддерживается |
| 409 | `stale_confirmation` | Подтверждение устаревшей версии; в `details` есть `current_version` |
| 409 | `already_published` | Эта версия уже опубликована |
| 422 | `deadline_required`, `deadline_in_past`, `group_required`, `not_publishable` | Черновик нельзя опубликовать |
| 422 | `validation_error` | Некорректный запрос, в том числе группа не из курса черновика |
| 500 | `internal_error` | Внутренняя ошибка, текст исключения не раскрывается |
| 503 | `source_unavailable` | Источник недоступен; в `details` есть `source` |

### Демо-стенд

- Сброс из консоли: `uv run python -m app.demo reset`.
- На общем стенде обязательно задайте `DEMO_ACCESS_CODE`: это единственная защита `POST /api/demo/reset`, ведь сбросить стенд может любой вошедший.
- `CORS_ORIGINS` — JSON-список адресов фронтенда, например `["http://localhost:5173"]`.
- `LLM_MAX_TOKENS` (2048), `LLM_TIMEOUT_SECONDS` (30) и `AGENT_TURN_BUDGET_SECONDS` (90) ограничивают длину ответа модели, ожидание одного запроса к шлюзу и весь ход агента.
- `LLM_JSON_SCHEMA` (`false`) включает строгую схему ответа в режиме `json`. По пробам со схемой модель реже вызывает инструменты, поэтому она выключена.

### Квота модели

На команду 1000 запросов и 1 000 000 токенов, один ход агента стоит 4–7 тысяч токенов. Не кладите ключ в `.env` без необходимости: интерфейс и весь API, кроме чата, работают без него.

Инструменты для проверки на реальной модели (каждый запуск тратит квоту):

```bash
PYTHONPATH=. uv run python scripts/probe_gateway.py --list        # список проб
PYTHONPATH=. uv run python scripts/probe_gateway.py --only chat_basic
PYTHONPATH=. uv run python scripts/try_turn.py --raw "Что у меня сегодня?"
```

Результаты проб: [docs/research/04-gateway-probes.md](docs/research/04-gateway-probes.md).
