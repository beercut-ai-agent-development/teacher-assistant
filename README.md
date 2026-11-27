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
