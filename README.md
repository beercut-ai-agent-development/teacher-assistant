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

## Демо презентации и проверки SQL

```sh
uv sync
uv run python -m app.demo reset
uv run uvicorn app.api.main:create_app --factory
```

В `/docs` открой `POST /api/auth/demo-login` и войди как `teacher-demo`.
Вставь полученный токен в **Authorize**. Если задан `DEMO_ACCESS_CODE`,
передай его в поле `access_code`.

- Для презентации отправь в `POST /api/chat` текст «Сделай слайды по JOIN» и
  `course_id: "db"`. Чат использует настроенный ключ GigaChat и возвращает
  адрес скачивания. Готовый структурированный план можно отправить прямо в
  `POST /api/tools/export_presentation`.
- Для отзыва передай в `POST /api/submissions` JSON с `course_id` и `text`
  или форму с `course_id` и файлом `.sql`. Примеры лежат в
  `app/demo/data/submissions/`. Затем передай `submission_id`,
  `assignment_anchor: "db/praktika-4#zadanie"` и
  `criteria_anchor: "db/praktika-4#kriterii-i-shkala"` в
  `POST /api/tools/review_submission` или в `POST /api/chat` вместе с текстом.
  Черновик можно открыть и отредактировать через `/api/drafts/{id}`.
- Для проверки конфликта форматов запусти
  `uv run python -m app.demo reset --pdf-conflict`. Обычный сброс возвращает
  исходные материалы. После сброса войди заново.

Для экспорта можно добавить поле `template` в запрос к чату или инструменту.
`sage` — светлый зелёный шаблон по умолчанию, `midnight` — тёмно-синий.
Оба используют макет «Title and Body» из адаптированного Slide Master.
Основа — [Minimal Elegant PPT от sky-awe](https://github.com/sky-awe/minimal-elegant-ppt-skill/tree/ad62d688bc5e417293899e97be0a8dd23a9e3236),
[лицензия MIT](app/export/templates/minimal-elegant-LICENSE.txt).
