# Веб-клиент помощника преподавателя

Одностраничное приложение на React 19 и дизайн-системе Astryx с темой «Кафедра». Говорит только с HTTP API из `app/api/` через пути `/api/*`.

## Запуск

Нужны Node 22 или новее и запущенный бэкенд этого репозитория. Из корня репозитория:

```bash
mkdir -p web/.tmp
STAND_NOW=2026-12-02T08:00:00+09:00 DB_PATH=web/.tmp/dev.db \
  uv run uvicorn app.api.main:create_app --factory --port 8000
```

В другом терминале:

```bash
cd web
npm install
npm run dev        # http://localhost:5173, /api проксируется на 127.0.0.1:8000
```

Если порт 8000 занят, запустите бэкенд на другом и передайте адрес: `API_TARGET=http://127.0.0.1:8010 npm run dev`. Порт самого клиента меняет `WEB_PORT`.

## Команды

| Команда | Что делает |
|---|---|
| `npm run dev` | сервер разработки с прокси `/api` |
| `npm run build` | проверка типов и сборка в `dist/` |
| `npm run preview` | раздаёт собранный `dist/` с тем же прокси |
| `npm run lint` | oxlint, предупреждения считаются ошибками |
| `npm run typecheck` | `tsc -b` |
| `npm test` | Vitest и Testing Library |
| `npm run api:types` | перегенерирует `src/api/schema.d.ts` из `/openapi.json` запущенного бэкенда |
| `npm run astryx -- <команда>` | CLI Astryx: `build`, `template`, `component`, `docs`, `doctor --built dist` |

## Устройство

- `src/app/` — провайдеры, сессия (`useSession`), выбор темы, маршруты всех десяти экранов, оболочка с навигацией.
- `src/api/` — клиент (`api.get/post/patch/put`, `api.download`, `ApiError`), сгенерированные типы и короткие имена в `types.ts`, запросы TanStack Query.
- `src/pages/<экран>/` — экраны. Готовы «Вход» и «Расписание», остальные показывают заголовок и назначение экрана.
- `src/motion/` — цвета для компонентов React Bits (`palette.ts`) и хуки медиа-предпочтений.
- `src/reactbits/` — исходники компонентов React Bits с лицензией в `LICENSE.md`.
- `themes/kafedra/` — тема «Кафедра», сделанная редактором тем Astryx; `src/themes/kafedra/` и `src/astryx-themes.ts` генерирует CLI, руками их не править.

Токен входа хранится в `sessionStorage` вкладки и уходит только в заголовке `Authorization`.

## Тема

Тема меняется только редактором Astryx:

```bash
npm run astryx -- experimental theme editor set kafedra <что> <значение>
npm run astryx -- experimental theme editor show kafedra --png   # посмотреть картинки
```

Каждое изменение пересобирает `src/themes/kafedra/`. Цвета React Bits в `src/motion/palette.ts` повторяют тему и правятся вместе с ней.
