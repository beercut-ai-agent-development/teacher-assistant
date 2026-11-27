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
