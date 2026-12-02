# Выкладка на стенд

Стенд — сервер команды с Docker и Compose, на котором уже работает обратный прокси (Caddy) другого проекта. Контейнер приложения не публикует портов: он подключается к внешней сети прокси (`PROXY_NETWORK`, по умолчанию `chinatradeco-site_default`) под именем `teacher-assistant-app`, а прокси направляет на `teacher-assistant-app:8000` и сам отвечает за TLS.

## Проверка до выкладки

Из корня репозитория запустите проверки без подключения к стенду:

```bash
bash -n deploy/rollout.sh
deploy/rollout.sh --dry-run root@example.invalid
uv run pytest -q tests/test_rollout.py tests/test_delivery.py tests/test_web_client.py
```

Эти проверки покрывают резервное копирование, откат, блокировку и ограничения путей
в локальных тестах. Перед запуском на общем сервере скрипт должен проверить второй
человек. После выкладки повторите [сценарии для жюри](../docs/JURY.md) на стенде.

## Одна команда

С машины разработчика, из корня репозитория:

```bash
deploy/rollout.sh --dry-run root@стенд                       # только показать шаги
deploy/rollout.sh --public-url https://адрес-стенда root@стенд # выложить
```

Второй аргумент — каталог на сервере, по умолчанию `/opt/teacher-assistant`. Скрипт запускают из git-клона с чистым деревом: незакоммиченные изменения в `app/`, `web/`, `deploy/`, `pyproject.toml`, `uv.lock` или `.python-version` он отказывается выкладывать (rsync копирует рабочее дерево, а не коммит); `--allow-dirty` выкладывает дерево как есть. Вне git-клона скрипт не запускается. В начале скрипт печатает коммит, который выкладывает; `--dry-run` работает и на изменённом дереве, только перечисляя изменения. Нужны npm, rsync и ssh с входом по ключу (скрипт не ждёт пароля); на сервере — вход под root (скрипт отдаёт каталог `data` пользователю контейнера), bash, `flock`, Docker Engine 25+ с Compose.

`--public-url` принимает только адрес `https://…` и применяется лишь при первой выкладке, когда создаётся файл настроек; позже он ничего не меняет — `PUBLIC_BASE_URL` правится в `/opt/teacher-assistant/.env` вручную.

## Что делает скрипт

1. Проверяет рабочее дерево (см. выше) и, только читая, каталог выкладки `DIR` на сервере: он должен отсутствовать, быть пустым или содержать файл-метку `DIR/.teacher-assistant` — обычный файл, не каталог и не ссылку. Непустой каталог без метки отвергается до сборки и до любого копирования, чтобы rsync с `--delete` не прошёлся по чужому каталогу; скрипт печатает точную команду, которой метку создают вручную (`ssh root@стенд touch /opt/teacher-assistant/.teacher-assistant`). Сам скрипт метку в непустом каталоге не создаёт никогда.
2. Собирает веб-клиент локально (`npm ci`, `npm run build` в `web/`): на небольшом сервере Node не запускается. Затем на сервере проверяет сеть прокси и ещё раз `DIR`; при первой выкладке каталог и метка создаются первым же шагом, раньше всего остального. Затем создаются подкаталоги, а `data/` отдаётся пользователю контейнера (uid 10001; ссылки внутри не разыменовываются).
3. Берёт блокировку `flock` на `DIR/.rollout.lock` и держит её отдельной ssh-сессией до конца выкладки: две выкладки одновременно не идут.
4. Копирует rsync'ом (без владельца и группы локальной машины) только `app/`, `web/dist/`, `deploy/`, `pyproject.toml`, `uv.lock`, `.python-version`. Локальный `.env`, `.git`, `data/`, тесты и `node_modules` не копируются никогда.
5. При первой выкладке создаёт на сервере `.env` (права 600) из `deploy/server.env.example`: генерирует `DEMO_ACCESS_CODE` и записывает его в файл, не показывая; `GIGACHAT_API_KEY` остаётся пустым — до тех пор отвечает офлайн-замена. Существующий `.env` не перезаписывается и не выводится.
6. До сборки удерживает образ контейнера стенда (работающего, остановленного или перезапускающегося) временным тегом `teacher-assistant-app:rollback-pending`, затем собирает новый образ по `deploy/Dockerfile.prebuilt`. Тег нужен потому, что сборка переносит `:latest` на новый образ, а хранилище образов containerd (Docker 29 на стенде) удаляет образ в тот же момент, как с него снят последний тег: без удерживающего тега старый образ пропал бы ещё до того, как его можно пометить. Только после удачной сборки удерживаемый образ помечается как `teacher-assistant-app:previous`, а временный тег снимается (снимается только тег — образ держит `:previous`). `nice -n 19` понижает приоритет только клиента `docker compose`; сама сборка идёт в демоне Docker (BuildKit) с обычным приоритетом. Если сборка не удалась, стенд не трогается, прежний `:previous` остаётся на месте; временный тег тоже остаётся — он безвреден, следующая выкладка его перезапишет. В классическом хранилище Docker (не containerd) образ, на который этот тег указывал, после перезаписи остаётся в хранилище без тега; он тоже безвреден, но место занимает до ручной очистки.
7. Если файл базы есть, снимает её копию средствами SQLite в `data/backup/<время>/app.db` одноразовым контейнером образа стенда (без сети, от пользователя приложения, `--memory 256m --pids-limit 64 --cap-drop ALL --security-opt no-new-privileges`) — так копия не зависит от состояния контейнера стенда. Каталог `data/backup` закрыт (права 700); скрипт создаёт его сам и не проходит через подложенную на его место ссылку. Хранятся три последние копии; удаляются только каталоги, чьё имя — ровно метка времени, которую пишет скрипт, всё прочее в `data/backup` остаётся на месте; только что снятая копия не удаляется никогда, даже если подложенные имена «новее» её, и после чистки скрипт проверяет, что она на месте. Если копия не удалась или пропала, выводится причина, и выкладка останавливается до замены контейнера.
8. Заменяет контейнер и ждёт проверки здоровья (`/api/health`, до 120 секунд).
9. Если новый контейнер не стал здоровым, скрипт останавливает его, возвращает копию базы (символические ссылки на месте базы или копии отвергаются, запись через них невозможна; копия пишется во временный файл `data/app.db.restore` и лишь последним шагом переносится на место `data/app.db`, так что сбой по дороге оставляет прежний файл), снова запускает предыдущий образ, удаляет неудачный образ по id, если он ещё есть в хранилище (в хранилище containerd он обычно исчезает сам, как только с него снят последний тег), и завершается с ошибкой. Последняя строка говорит правду: «ROLLED BACK» — только если предыдущий образ здоров и база восстановлена (или не тронута, когда копии не было); иначе «ROLLBACK FAILED». На это время стенд не отвечает — до двух минут ожидания плюс перезапуск. После удачной выкладки удаляется (по id, без `prune`) образ, который был `:previous` до неё, — если он ещё есть в хранилище: в хранилище containerd он обычно исчезает сам, как только `:previous` переходит на другой образ. При первой выкладке возвращаться не к чему: нездоровый новый контейнер останавливается (`compose stop app`), чтобы не перезапускаться в общей сети прокси, и скрипт об этом пишет.

**Образа стенда уже нет в хранилище.** Так было на стенде: хранилище containerd удаляет образ вместе с последним тегом, и после сборки прежней версией скрипта (или прерванной выкладки) образа работающего контейнера в нём не осталось. Контейнер продолжает работать со своего снимка, но вернуться к его образу нельзя. Скрипт тогда не отказывается, а до сборки один раз пишет в stderr: `the stand's container runs an image that is no longer in the image store: if the new container does not become healthy, there will be no previous image to go back to` — и продолжает. Так скрипт понимает только ответ Docker `No such image`; любую другую ошибку этой проверки (демон не отвечает, ошибка сокета) он показывает и останавливается до сборки со строкой `could not ask Docker about the stand's image: nothing was changed`. Копию базы он снимает новым образом, `:previous` до замены не трогает. Если новый контейнер не стал здоровым, скрипт останавливает его, возвращает копию базы и никакого прежнего образа не запускает: стенд не отвечает, пока его не починят руками. Последняя строка — `ROLLBACK FAILED: there was no previous image to go back to …` с пометкой о базе; что делать по каждой пометке — в шаге 6 порядка для оператора.

Если связь оборвалась посреди шага 8–9, замена могла не завершиться (команда на сервере не продолжает работу отдельно). Тогда на сервере проверяют: `docker compose -p teacher-assistant --project-directory DIR -f DIR/deploy/compose.server.yml ps -a` (контейнер есть и `healthy`?), `docker image ls teacher-assistant-app` (какие образы `latest` и `previous`) и `ls -lab DIR/data/backup`. Выкладку запускают заново, только если `ps -a` показывает ровно один контейнер и он `healthy`; иначе действуют как при «ROLLBACK FAILED» (шаг 6 порядка ниже): повторная выкладка пометила бы `:previous` нездоровый новый образ и сняла бы копию базы в неизвестном состоянии.

### Зависшая блокировка

Блокировку держит не сам файл `DIR/.rollout.lock`, а процесс на сервере, который его открыл (оболочка с `cat` из ssh-сессии выкладки). Обычно она снимается сама: при выходе скрипта или по сигналу. При обрыве связи локальный ssh замечает его за минуту (проверка каждые 15 секунд), но сервер узнаёт об этом только по своим проверкам соединения (`ClientAliveInterval` sshd или keepalive TCP) — до тех пор процесс на сервере жив и блокировка остаётся занятой, иногда надолго. Если выкладка сообщает, что блокировка занята, а другой выкладки нет:

```bash
fuser -v DIR/.rollout.lock          # кто держит (или: lsof DIR/.rollout.lock)
ps -o pid,etime,cmd -p PID          # убедиться, что это старая сессия выкладки
kill PID                            # блокировка освобождается вместе с процессом
```

Файл `DIR/.rollout.lock` удалять не нужно: удаление занятого файла не снимает блокировку, а дало бы двум выкладкам разные файлы.

## Выкладка на стенд: порядок для оператора

Метка `/opt/teacher-assistant/.teacher-assistant` на стенде уже есть, а контейнер `teacher-assistant-app-1` работает на образе, собранном `compose build` этого скрипта. Каждая выкладка — по шагам; `HOST` — адрес сервера.

1. Только посмотреть. Каталоги `app`, `deploy`, `web/dist` синхронизируются с `--delete`: всё, что в них сделано руками, пропадёт.

   ```bash
   ssh root@HOST 'ls -lab /opt/teacher-assistant /opt/teacher-assistant/data /opt/teacher-assistant/data/backup'   # -b: имена из data/ печатаются экранированными
   ssh root@HOST 'docker compose -p teacher-assistant --project-directory /opt/teacher-assistant -f /opt/teacher-assistant/deploy/compose.server.yml ps -a'
   ssh root@HOST 'docker image ls teacher-assistant-app; docker ps --format "{{.Names}}  {{.Status}}"'
   ssh root@HOST 'df -h / /var/lib/docker; free -m'
   ssh root@HOST 'stat -c "%F %u:%g %a %n" /opt/teacher-assistant/data/app.db'      # ожидается: regular file 10001:10001 (номера, не имена: пользователя 10001 на сервере нет)
   ssh root@HOST "docker inspect -f '{{index .Config.Labels \"com.docker.compose.project\"}}' teacher-assistant-app-1"   # ожидается: teacher-assistant
   npm --prefix web ci && npm --prefix web run build
   for d in app deploy web/dist; do rsync -n -ai --delete --exclude '.env*' --exclude __pycache__ --exclude .DS_Store "$d/" "root@HOST:/opt/teacher-assistant/$d/"; done | grep '^\*deleting'   # что будет удалено; пусто или только старые файлы релиза
   ```

   Вывод `docker ps` сохраните: по нему в шаге 5 сверяют, что другие сайты не перезапускались.

   Метка проекта compose должна быть `teacher-assistant`. Если она другая или пустая (контейнер поднимали руками или другим проектом), скрипт не найдёт контейнер стенда (`compose ps -a` проекта `teacher-assistant` пуст), примет выкладку за первую — без удерживающего тега и без пути назад — и compose попытается создать второй контейнер `app` рядом с работающим. Пока метка не `teacher-assistant`, скрипт не запускают: сначала выясняют, кто и как поднял этот контейнер.

2. Образ работающего контейнера: есть ли он в хранилище и совпадает ли с `teacher-assistant-app:latest`. Откат идёт к образу контейнера (скрипт берёт его по id и удерживает тегом), поэтому важно, что он ещё в хранилище:

   ```bash
   ssh root@HOST 'id=$(docker inspect --format "{{.Image}}" teacher-assistant-app-1); echo "container: $id"; echo "latest:    $(docker image inspect --format "{{.Id}}" teacher-assistant-app:latest)"; docker image inspect --format "in store:  {{.Id}} {{.RepoTags}}" "$id"'
   ```

   - Три строки с одним id — обычное состояние: при неудаче выкладка вернётся к этому образу.
   - `latest` отличается от `container` — `:latest` пересобирали (например, прерванной выкладкой) без замены контейнера. Откат всё равно пойдёт к образу контейнера, если он в хранилище, но сначала выясните, что это за `:latest` и почему контейнер на нём не работает.
   - Последняя команда отвечает `No such image` — образа контейнера в хранилище уже нет. Скрипт предупредит об этом и пойдёт дальше, но при нездоровом новом контейнере возвращаться будет не к чему (см. «Образа стенда уже нет в хранилище» выше): выкладывайте только проверенный коммит, в тихое время и со своей копией базы из шага 3.

3. Своя копия базы вне `DIR` (онлайн-копия SQLite через `docker exec`):

   ```bash
   ssh root@HOST bash -s <<'EOF'
   set -eu
   mkdir -p -m 700 /root/ta-backup
   docker exec teacher-assistant-app-1 python -c 'import sqlite3; d = sqlite3.connect("/app/data/manual-copy.db"); sqlite3.connect("/app/data/app.db").backup(d); d.close()'
   f=/opt/teacher-assistant/data/manual-copy.db
   [ -f "$f" ] && [ ! -L "$f" ] || { echo "manual-copy.db is not a regular file" >&2; exit 1; }
   mv -- "$f" "/root/ta-backup/app-$(date -u +%Y%m%dT%H%M%SZ).db"
   ls -l /root/ta-backup
   EOF
   ```

4. Сначала показать шаги, затем выложить в тихое время (стенд может не отвечать до двух минут, если что-то пойдёт не так):

   ```bash
   deploy/rollout.sh --dry-run root@HOST
   deploy/rollout.sh root@HOST
   ```

   Ожидаемые строки: `rolling out commit <hash>`, `settings file exists, left unchanged: /opt/teacher-assistant/.env`, `+ docker image tag sha256:… teacher-assistant-app:rollback-pending` до сборки и `+ docker image tag teacher-assistant-app:rollback-pending teacher-assistant-app:previous` после неё, `database copied to /opt/teacher-assistant/data/backup/<время>/app.db`, `the new container is healthy`, в конце `==> Done: …`. `--public-url` не нужен: `.env` уже есть.

5. Проверить:

   ```bash
   ssh root@HOST 'docker compose -p teacher-assistant --project-directory /opt/teacher-assistant -f /opt/teacher-assistant/deploy/compose.server.yml ps -a'   # один контейнер, healthy
   ssh root@HOST 'docker image ls teacher-assistant-app'                         # latest — новый, previous — образ контейнера из шага 2, rollback-pending нет
   ssh root@HOST 'ls -lab /opt/teacher-assistant/data/backup'                     # новая копия с меткой этой выкладки
   ssh root@HOST 'docker ps --format "{{.Names}}  {{.Status}}"'                  # у других сайтов время работы не сбросилось
   ```

   Если выкладка меняет основы слов для поиска или демо-данные, сбросьте демо-набор на экране «Стенд».

6. Если вывод кончается строкой «ROLLBACK FAILED»: выкладку НЕ запускать заново — следующая выкладка пометит `:previous` уже другой образ и снимет копию с базы в неизвестном состоянии. Сначала посмотреть:

   ```bash
   ssh root@HOST 'docker compose -p teacher-assistant --project-directory /opt/teacher-assistant -f /opt/teacher-assistant/deploy/compose.server.yml ps -a; docker compose -p teacher-assistant --project-directory /opt/teacher-assistant -f /opt/teacher-assistant/deploy/compose.server.yml logs --no-color --tail 100 app'
   ssh root@HOST 'docker image ls teacher-assistant-app; ls -lab /opt/teacher-assistant/data /opt/teacher-assistant/data/backup'
   ```

   Копии базы: снятая этой выкладкой — `data/backup/<время>/app.db` (путь есть в выводе скрипта), своя — в `/root/ta-backup/`. Строка «ROLLBACK FAILED» говорит, что именно не вышло (контейнер не остановился, база не восстановлена или прежний образ не стал здоровым). Вернуть стенд руками — остановить контейнер, положить копию так же, как скрипт (через временный файл), вернуть прежний образ и запустить (если строка говорит `there was no previous image to go back to`, этот блок не подходит: `:previous` — не образ, на котором работал стенд, и запускать его вслепую нельзя; стенд поднимают выкладкой исправленного коммита, проверив его `--dry-run` и шаги 1–3). Что с базой в этом случае, говорит пометка в той же строке (`$C` — команда compose из блока ниже):

   - `the database was restored from …` — база возвращена из копии этой выкладки; дальше — выкладка исправленного коммита.
   - `the database could NOT be restored from …` — база не возвращена: остановите контейнер (`$C stop app`), положите копию из этого пути командами из блока ниже (без двух последних строк — `docker image tag` и `up`), затем выкладывайте исправленный коммит.
   - `the database was not restored: the new container could not be stopped` — новый контейнер, возможно, всё ещё пишет в базу: сначала остановите его руками (`$C stop app`, при отказе — `docker stop teacher-assistant-app-1`), затем верните базу, как в предыдущем пункте.
   - `the database was not touched (there was no copy)` — файла базы не было, возвращать нечего.

   Учтите: следующая выкладка удержит и пометит `:previous` образ неудачного контейнера (на него указывает `:latest`). Если и исправленный коммит не станет здоровым, скрипт «откатится» к заведомо плохому образу и закончит строкой «ROLLBACK FAILED» — поэтому исправление сначала проверяют локально (`docker compose up --build` по README) и только потом выкладывают.

   Блок для возврата руками, когда прежний образ есть:

   ```bash
   ssh root@HOST bash -s <<'EOF'
   set -eu
   D=/opt/teacher-assistant
   C="docker compose -p teacher-assistant --project-directory $D -f $D/deploy/compose.server.yml"
   SRC=$D/data/backup/ВРЕМЯ/app.db                  # или /root/ta-backup/app-….db
   [ -f "$SRC" ] && [ ! -L "$SRC" ] && [ ! -L "$D/data/app.db" ] || { echo "bad SRC or app.db" >&2; exit 1; }
   $C stop app
   rm -f -- "$D/data/app.db.restore"
   install -m 644 -o 10001 -g 10001 "$SRC" "$D/data/app.db.restore"
   rm -f -- "$D/data/app.db-wal" "$D/data/app.db-shm"
   mv -f -- "$D/data/app.db.restore" "$D/data/app.db"
   docker image tag teacher-assistant-app:previous teacher-assistant-app:latest
   $C up -d --no-build --wait --wait-timeout 120 app
   EOF
   ```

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

- Код доступа владелец смотрит сам. Команда печатает код в терминал: не запускайте её в общем терминале, при демонстрации экрана или в записываемой сессии.

  ```bash
  ssh root@HOST 'grep DEMO_ACCESS_CODE /opt/teacher-assistant/.env'
  ```

  Ключ модели владелец добавляет из своего локального `.env` (ключ идёт через stdin и не попадает в командную строку):

  ```bash
  grep '^GIGACHAT_API_KEY=' .env | ssh root@HOST 'cd /opt/teacher-assistant && umask 077 && { grep -v "^GIGACHAT_API_KEY=" .env; cat; } > .env.new && mv .env.new .env && docker compose -p teacher-assistant --project-directory . -f deploy/compose.server.yml up -d --force-recreate app'
  ```

  Скрипт выкладки не делает ни того, ни другого.

- После выкладки, которая меняет основы слов для поиска или демо-данные, демо-набор сбрасывают на экране «Стенд» веб-клиента.
