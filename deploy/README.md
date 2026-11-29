# Выкладка на стенд

Стенд — сервер команды с Docker и Compose, на котором уже работает обратный прокси (Caddy) другого проекта. Контейнер приложения не публикует портов: он подключается к внешней сети прокси (`PROXY_NETWORK`, по умолчанию `chinatradeco-site_default`) под именем `teacher-assistant-app`, а прокси направляет на `teacher-assistant-app:8000` и сам отвечает за TLS.

## Одна команда

С машины разработчика, из корня репозитория:

```bash
deploy/rollout.sh --dry-run root@стенд                       # только показать шаги
deploy/rollout.sh --public-url https://адрес-стенда root@стенд # выложить
```

Второй аргумент — каталог на сервере, по умолчанию `/opt/teacher-assistant`. Нужны npm, rsync и ssh с входом по ключу (скрипт не ждёт пароля); на сервере — вход под root (скрипт отдаёт каталог `data` пользователю контейнера), bash, `flock`, Docker Engine 25+ с Compose.

`--public-url` принимает только адрес `https://…` и применяется лишь при первой выкладке, когда создаётся файл настроек; позже он ничего не меняет — `PUBLIC_BASE_URL` правится в `/opt/teacher-assistant/.env` вручную.

## Что делает скрипт

1. Собирает веб-клиент локально (`npm ci`, `npm run build` в `web/`): на небольшом сервере Node не запускается.
2. На сервере проверяет сеть прокси и каталог выкладки: каталог должен отсутствовать, быть пустым или содержать файл-метку `.teacher-assistant`. Непустой каталог без метки отвергается до любого копирования, чтобы rsync с `--delete` не прошёлся по чужому каталогу. Метка создаётся при первой выкладке; каталог нынешнего стенда появился раньше метки, и её один раз создают вручную: `ssh root@стенд touch /opt/teacher-assistant/.teacher-assistant`. Затем создаёт каталоги и отдаёт `data/` пользователю контейнера (uid 10001).
3. Берёт блокировку `flock` на `/opt/teacher-assistant/.rollout.lock` и держит её до конца: две выкладки одновременно не идут.
4. Копирует rsync'ом (без владельца и группы локальной машины) только `app/`, `web/dist/`, `deploy/`, `pyproject.toml`, `uv.lock`, `.python-version`. Локальный `.env`, `.git`, `data/`, тесты и `node_modules` не копируются никогда.
5. При первой выкладке создаёт на сервере `.env` (права 600) из `deploy/server.env.example`: генерирует `DEMO_ACCESS_CODE` и записывает его в файл, не показывая; `GIGACHAT_API_KEY` остаётся пустым — до тех пор отвечает офлайн-замена. Существующий `.env` не перезаписывается и не выводится.
6. Помечает работающий образ как `teacher-assistant-app:previous` и собирает новый по `deploy/Dockerfile.prebuilt` с пониженным приоритетом (`nice -n 19`). Если сборка не удалась, работающий контейнер не трогается.
7. Снимает копию базы средствами SQLite в `data/backup/<время>/app.db` (хранятся три последние), заменяет контейнер и ждёт проверки здоровья (`/api/health`, до 120 секунд).
8. Если новый контейнер не стал здоровым, скрипт останавливает его, возвращает копию базы, снова запускает предыдущий образ и завершается с ошибкой. На это время стенд не отвечает — до двух минут ожидания плюс перезапуск. После удачной выкладки удаляется (по id, без `prune`) образ, который был `:previous` до неё.

База SQLite лежит в `/opt/teacher-assistant/data` и переживает любую выкладку. Контейнер ограничен 512 МБ памяти (использует около 80 МБ).

## Стенд команды

- Адрес: https://teacher.94-228-173-231.sslip.io. Выкладка лежит в `/opt/teacher-assistant`; контейнер `teacher-assistant-app-1` портов не публикует.
- TLS и адрес принадлежат общему Caddy сервера (контейнер другого проекта). Стенд — один блок в `/opt/chinatradeco/Caddyfile`:

  ```
  teacher.94-228-173-231.sslip.io {
  	encode zstd gzip
  	header X-Robots-Tag "noindex, nofollow"
  	reverse_proxy teacher-assistant-app:8000
  }
  ```

- Осторожно: этот Caddyfile смонтирован в контейнер прокси отдельным файлом только для чтения. Если заменить файл на диске (редактор или rsync пишут новый файл), контейнер продолжит видеть старую копию, и `caddy reload` внутри контейнера загрузит СТАРУЮ конфигурацию. Изменённый файл применяется так:

  ```bash
  docker cp /opt/chinatradeco/Caddyfile chinatradeco-site-caddy-1:/tmp/Caddyfile.new
  docker exec chinatradeco-site-caddy-1 caddy validate --config /tmp/Caddyfile.new --adapter caddyfile
  docker exec chinatradeco-site-caddy-1 caddy reload --config /tmp/Caddyfile.new --adapter caddyfile
  ```

  или перезапуском контейнера прокси — это несколько секунд простоя для всех сайтов на нём.

- Код доступа владелец смотрит сам:

  ```bash
  ssh root@HOST 'grep DEMO_ACCESS_CODE /opt/teacher-assistant/.env'
  ```

  Ключ модели владелец добавляет из своего локального `.env` (ключ идёт через stdin и не попадает в командную строку):

  ```bash
  grep '^GIGACHAT_API_KEY=' .env | ssh root@HOST 'cd /opt/teacher-assistant && umask 077 && { grep -v "^GIGACHAT_API_KEY=" .env; cat; } > .env.new && mv .env.new .env && docker compose -p teacher-assistant --project-directory . -f deploy/compose.server.yml up -d --force-recreate app'
  ```

  Скрипт выкладки не делает ни того, ни другого.

- После выкладки, которая меняет основы слов для поиска или демо-данные, демо-набор сбрасывают на экране «Стенд» веб-клиента.
