// Answers of the offline backend (LLM_OFFLINE=true, STAND_NOW=2026-12-02T08:00:00+09:00), captured
// from `POST /api/chat` and the routes the conversation reads. Generated once; edit only to trim.
import type { AgentReply, ConversationsResponse, Draft, MessagesResponse, PublicationsResponse, Section, SubmissionInfo } from '@/api/types'


/** S1 «Что у меня сегодня?»: one schedule step, offline. */
export const REPLY_S1: AgentReply = {
  "conversation_id": "cnv_6bba96404491",
  "request_id": "req_a75e3bee0bee",
  "trace_id": "trc_b27c058633ee",
  "status": "ok",
  "text": "Занятия на сегодня (02.12.2026):\n- 02.12.2026, 09:00–10:30 — Базы данных, практика, группа ИС-21, аудитория А-305. Тема: SQL JOIN.\n- 02.12.2026, 11:00–12:30 — Анализ данных, практика, группа ПИ-22, аудитория Б-204. Тема: SQL JOIN.\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "get_schedule",
      "status": "ok",
      "detail_code": null,
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** S2 «Что сдавать по JOIN?»: the course clarification. */
export const REPLY_S2_CLARIFY: AgentReply = {
  "conversation_id": "cnv_15e0dc4d6c2e",
  "request_id": "req_35bd088b77f9",
  "trace_id": "trc_cd393397f200",
  "status": "ok",
  "text": "Запрос подходит к нескольким курсам: «Анализ данных», «Базы данных». Назовите курс, и я продолжу.\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "search_course",
      "status": "needs_clarification",
      "detail_code": "course_ambiguous",
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** S2 «Анализ данных»: the answer with one citation. */
export const REPLY_S2_ANSWER: AgentReply = {
  "conversation_id": "cnv_15e0dc4d6c2e",
  "request_id": "req_4e0416c1d52a",
  "trace_id": "trc_adf9421f0bc6",
  "status": "ok",
  "text": "На занятии объединяем таблицы `orders` и `customers` запросом JOIN и готовим данные для анализа.\n\nЧто сдавать: CSV-файл `join_result.csv` с результатом объединения (столбцы `order_id`, `customer_name`, `city`, `amount`). Сам SQL-запрос сдавать не нужно, проверяется только выгрузка. [1]\n\nИсточники:\n[1] Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "da/praktikum#tema-4-sql-join",
          "title": "Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN"
        },
        {
          "anchor": "da/praktikum#tema-5-agregaciya-i-svodnye-tablicy",
          "title": "Практикум по курсу «Анализ данных» — Тема 5. Агрегация и сводные таблицы"
        },
        {
          "anchor": "da/praktikum#tema-3-filtraciya-i-sortirovka-dannyh",
          "title": "Практикум по курсу «Анализ данных» — Тема 3. Фильтрация и сортировка данных"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "da/praktikum#tema-4-sql-join",
      "title": "Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN"
    }
  ],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** S3: a lesson plan and an assignment, two drafts. */
export const REPLY_S3: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_3503efc7d439",
  "trace_id": "trc_89461fcddf76",
  "status": "ok",
  "text": "Черновик сохранён: план занятия, версия 1. Курс «Базы данных», группа ИС-21.\nЗаголовок: План занятия: SQL JOIN\n\nТема: SQL JOIN\nЗанятие: 02.12.2026, 09:00–10:30, практика, группа ИС-21, аудитория А-305. Длительность: 90 мин.\n\nУчебные результаты\nСтуденты разбирают тему занятия; студенты применяют её на практике.\n\nЭтапы\n1. Организационный момент и цели — 5 мин. Преподаватель называет тему и цели занятия.\n2. Объяснение темы с примером — 20 мин. Преподаватель объясняет тему по материалам курса.\n3. Практическая работа — 45 мин. Студенты выполняют практическую часть по материалам курса.\n4. Разбор результатов и типичных ошибок — 15 мин. Преподаватель разбирает результаты и типичные ошибки.\n5. Итоги и домашнее задание — 5 мин. Преподаватель подводит итоги и называет домашнее задание.\nИтого: 90 мин.\n\nПрактическая активность\nСтуденты выполняют упражнение по теме занятия и показывают результат.\n\nЧерновик сохранён: задание, версия 1. Курс «Базы данных», группа ИС-21.\nЗаголовок: Практика 4. Соединения таблиц (JOIN)\n\nУсловие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.\n\nСрок сдачи не задан. Назовите его до публикации.\n\nИсточники:\n[1] Практика 4. Соединения таблиц (JOIN)\n[2] Практика 4. Соединения таблиц (JOIN) — Цели\n[3] Практика 4. Соединения таблиц (JOIN) — Учебная база\n[4] Практика 4. Соединения таблиц (JOIN) — Задание\n[5] Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n[6] Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n[7] Методические указания по курсу «Базы данных» — Оценивание\n[8] Методические указания по курсу «Базы данных» — Сроки\n[9] Методические указания по курсу «Базы данных» — Практики по SQL JOIN\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "get_schedule",
      "status": "ok",
      "detail_code": null,
      "sources": []
    },
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/metodichka#ocenivanie",
          "title": "Методические указания по курсу «Базы данных» — Оценивание"
        },
        {
          "anchor": "db/metodichka#sroki",
          "title": "Методические указания по курсу «Базы данных» — Сроки"
        },
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        },
        {
          "anchor": "db/metodichka#praktiki-po-sql-join",
          "title": "Методические указания по курсу «Базы данных» — Практики по SQL JOIN"
        }
      ]
    },
    {
      "tool": "save_draft",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        },
        {
          "anchor": "db/praktika-4#celi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Цели"
        },
        {
          "anchor": "db/praktika-4#uchebnaya-baza",
          "title": "Практика 4. Соединения таблиц (JOIN) — Учебная база"
        },
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        },
        {
          "anchor": "db/praktika-4#kriterii-i-shkala",
          "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
        },
        {
          "anchor": "db/metodichka#ocenivanie",
          "title": "Методические указания по курсу «Базы данных» — Оценивание"
        },
        {
          "anchor": "db/metodichka#sroki",
          "title": "Методические указания по курсу «Базы данных» — Сроки"
        },
        {
          "anchor": "db/metodichka#praktiki-po-sql-join",
          "title": "Методические указания по курсу «Базы данных» — Практики по SQL JOIN"
        }
      ]
    },
    {
      "tool": "save_draft",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        },
        {
          "anchor": "db/praktika-4#kriterii-i-shkala",
          "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "db/praktika-4#intro",
      "title": "Практика 4. Соединения таблиц (JOIN)"
    },
    {
      "anchor": "db/praktika-4#celi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Цели"
    },
    {
      "anchor": "db/praktika-4#uchebnaya-baza",
      "title": "Практика 4. Соединения таблиц (JOIN) — Учебная база"
    },
    {
      "anchor": "db/praktika-4#zadanie",
      "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
    },
    {
      "anchor": "db/praktika-4#format-sdachi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
    },
    {
      "anchor": "db/praktika-4#kriterii-i-shkala",
      "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
    },
    {
      "anchor": "db/metodichka#ocenivanie",
      "title": "Методические указания по курсу «Базы данных» — Оценивание"
    },
    {
      "anchor": "db/metodichka#sroki",
      "title": "Методические указания по курсу «Базы данных» — Сроки"
    },
    {
      "anchor": "db/metodichka#praktiki-po-sql-join",
      "title": "Методические указания по курсу «Базы данных» — Практики по SQL JOIN"
    }
  ],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [
    {
      "id": "drf_e3fbca5ab6aa",
      "kind": "lesson_plan",
      "title": "План занятия: SQL JOIN",
      "version": 1
    },
    {
      "id": "drf_69d00a5885ba",
      "kind": "assignment",
      "title": "Практика 4. Соединения таблиц (JOIN)",
      "version": 1
    }
  ],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** S5: the deadline set (version 2) and a preview; the text repeats the body. */
export const REPLY_S5: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_f17b89f72135",
  "trace_id": "trc_4adefaf642ee",
  "status": "ok",
  "text": "Черновик обновлён: задание, версия 2.\nСрок сдачи: 06.12.2026 18:00.\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.\n\nПредпросмотр публикации:\nКурс: Базы данных\nГруппа: ИС-21\nЗаголовок: Практика 4. Соединения таблиц (JOIN)\nСрок: 06.12.2026 18:00\nТекст:\nУсловие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.\n\nНичего не опубликовано. Чтобы опубликовать именно эту версию, ответьте «Подтверждаю». Чтобы отменить, ответьте «Отмена».",
  "trace": [
    {
      "tool": "update_draft",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        },
        {
          "anchor": "db/praktika-4#kriterii-i-shkala",
          "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
        }
      ]
    },
    {
      "tool": "prepare_publication",
      "status": "ok",
      "detail_code": null,
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [
    {
      "id": "drf_69d00a5885ba",
      "kind": "assignment",
      "title": "Практика 4. Соединения таблиц (JOIN)",
      "version": 2
    }
  ],
  "preview": {
    "id": "prv_f7f5995fb469",
    "draft_id": "drf_69d00a5885ba",
    "version": 2,
    "content_hash": "7f196764515054e3df77760db4963c0a7569924dd136953084ba91251cef0816",
    "teacher_id": "teacher-demo",
    "status": "pending",
    "kind": "assignment",
    "course_id": "db",
    "course_title": "Базы данных",
    "group_id": "ИС-21",
    "title": "Практика 4. Соединения таблиц (JOIN)",
    "body": "Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.",
    "deadline": "2026-12-06T18:00:00+09:00",
    "created_at": "2026-12-02T08:00:00+09:00"
  },
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** S6 «Отмена». */
export const REPLY_S6_CANCEL: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_875f0374b851",
  "trace_id": "trc_c1d13fd8109b",
  "status": "ok",
  "text": "Публикация отменена. Черновик сохранён, в журнал ничего не добавлено.",
  "trace": [
    {
      "tool": "cancel_publication",
      "status": "ok",
      "detail_code": null,
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": false,
  "files": [],
  "review": null
}

/** S6 «Подтверждаю» on an outdated version. */
export const REPLY_S6_STALE: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_954014f44548",
  "trace_id": "trc_7c0ec08e7326",
  "status": "ok",
  "text": "Ничего не опубликовано: подтверждение относится к устаревшей версии. Текст менялся или публикация была отменена. Проверьте актуальную версию (версия 3) и запросите публикацию заново.",
  "trace": [
    {
      "tool": "confirm_publication",
      "status": "invalid",
      "detail_code": "stale_confirmation",
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": false,
  "files": [],
  "review": null
}

/** S7 «Подтверждаю»: published. */
export const REPLY_S7_PUBLISHED: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_bb8d27567b58",
  "trace_id": "trc_f13d0acd6aad",
  "status": "ok",
  "text": "Опубликовано. Запись pub_5ec2f161f3fc: задание для группы ИС-21, курс «Базы данных». Срок: 06.12.2026 18:00.",
  "trace": [
    {
      "tool": "confirm_publication",
      "status": "ok",
      "detail_code": null,
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [],
  "preview": null,
  "publication": {
    "id": "pub_5ec2f161f3fc",
    "preview_id": "prv_a86c3a0b9c7d",
    "draft_id": "drf_69d00a5885ba",
    "version": 3,
    "kind": "assignment",
    "course_id": "db",
    "group_id": "ИС-21",
    "title": "Практика 4. Соединения таблиц (JOIN)",
    "body": "Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nТребование назвать файл по фамилии\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.",
    "deadline": "2026-12-06T18:00:00+09:00",
    "teacher_id": "teacher-demo",
    "published_at": "2026-12-02T08:00:00+09:00"
  },
  "offline": false,
  "files": [],
  "review": null
}

/** S7 «Подтверждаю» again: already published, no new record. */
export const REPLY_S7_REPEAT: AgentReply = {
  "conversation_id": "cnv_aa758a6b1eb3",
  "request_id": "req_a9284aedd5a6",
  "trace_id": "trc_6107ac75bbb8",
  "status": "ok",
  "text": "Эта версия уже опубликована, дубликат не создан. Запись pub_5ec2f161f3fc.",
  "trace": [
    {
      "tool": "confirm_publication",
      "status": "ok",
      "detail_code": "already_published",
      "sources": []
    }
  ],
  "sources": [],
  "draft_id": "drf_69d00a5885ba",
  "drafts": [],
  "preview": null,
  "publication": {
    "id": "pub_5ec2f161f3fc",
    "preview_id": "prv_a86c3a0b9c7d",
    "draft_id": "drf_69d00a5885ba",
    "version": 3,
    "kind": "assignment",
    "course_id": "db",
    "group_id": "ИС-21",
    "title": "Практика 4. Соединения таблиц (JOIN)",
    "body": "Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nТребование назвать файл по фамилии\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.",
    "deadline": "2026-12-06T18:00:00+09:00",
    "teacher_id": "teacher-demo",
    "published_at": "2026-12-02T08:00:00+09:00"
  },
  "offline": false,
  "files": [],
  "review": null
}

/** S9: the slides. */
export const REPLY_S9: AgentReply = {
  "conversation_id": "cnv_02992b7ceb8b",
  "request_id": "req_81f05989340a",
  "trace_id": "trc_14589dfe0a79",
  "status": "ok",
  "text": "Презентация готова: SQL JOIN, ИС-21.pptx, слайдов: 5. Скачайте её кнопкой под ответом или в разделе «Файлы».\n\nИсточники:\n[1] Практика 4. Соединения таблиц (JOIN) — Цели\n[2] Лекция 4. Соединения таблиц — INNER JOIN\n[3] Практика 4. Соединения таблиц (JOIN) — Задание\n[4] Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "get_schedule",
      "status": "ok",
      "detail_code": null,
      "sources": []
    },
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        },
        {
          "anchor": "db/metodichka#praktiki-po-sql-join",
          "title": "Методические указания по курсу «Базы данных» — Практики по SQL JOIN"
        },
        {
          "anchor": "db/praktika-4#kriterii-i-shkala",
          "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
        },
        {
          "anchor": "db/lekciya-4#inner-join",
          "title": "Лекция 4. Соединения таблиц — INNER JOIN"
        },
        {
          "anchor": "db/praktika-4#celi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Цели"
        }
      ]
    },
    {
      "tool": "export_presentation",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#celi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Цели"
        },
        {
          "anchor": "db/lekciya-4#inner-join",
          "title": "Лекция 4. Соединения таблиц — INNER JOIN"
        },
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "db/praktika-4#celi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Цели"
    },
    {
      "anchor": "db/lekciya-4#inner-join",
      "title": "Лекция 4. Соединения таблиц — INNER JOIN"
    },
    {
      "anchor": "db/praktika-4#zadanie",
      "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
    },
    {
      "anchor": "db/praktika-4#format-sdachi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
    }
  ],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [
    {
      "id": "file_88d6d35101cb",
      "name": "SQL JOIN, ИС-21.pptx",
      "kind": "pptx",
      "size": 23123,
      "url": "/api/files/file_88d6d35101cb"
    }
  ],
  "review": null
}

/** S10: a review of an attached work. */
export const REPLY_S10: AgentReply = {
  "conversation_id": "cnv_4daf46a4925b",
  "request_id": "req_b8025463fc12",
  "trace_id": "trc_7c36b33a07e0",
  "status": "ok",
  "text": "Черновик сохранён: отзыв, версия 1. Курс «Базы данных», группа ИС-21.\nЗаголовок: Отзыв: ivanov-practice4.sql\n\nРабота: ivanov-practice4.sql\nЗадание: Практика 4. Соединения таблиц (JOIN)\n\nКритерии\n1. INNER JOIN — 3 из 3. Найдено: INNER JOIN customers AS c ON c.id = o.customer_id\n2. LEFT JOIN — 0 из 3. Не найдено. Начните запрос с customers и присоедините orders через LEFT JOIN.\n3. Сравнение результатов — 0 из 4. Не найдено. Добавьте в конце файла комментарий: сравните результаты двух запросов и объясните, почему LEFT JOIN сохраняет клиентов без заказов.\nПредложенные баллы: 3 из 10.\n\nКомментарий для студента\nСверьте работу с критериями задания и исправьте пункты, где ничего не найдено.\n\nИсточник критериев: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/metodichka#obschie-pravila-sdachi-rabot",
          "title": "Методические указания по курсу «Базы данных» — Общие правила сдачи работ"
        },
        {
          "anchor": "db/metodichka#sroki",
          "title": "Методические указания по курсу «Базы данных» — Сроки"
        },
        {
          "anchor": "db/metodichka#podgotovka-k-praktike-4",
          "title": "Методические указания по курсу «Базы данных» — Подготовка к практике 4"
        },
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        },
        {
          "anchor": "db/metodichka#praktiki-po-sql-join",
          "title": "Методические указания по курсу «Базы данных» — Практики по SQL JOIN"
        }
      ]
    },
    {
      "tool": "review_submission",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4#zadanie",
          "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
        },
        {
          "anchor": "db/praktika-4#kriterii-i-shkala",
          "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "db/praktika-4#zadanie",
      "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
    },
    {
      "anchor": "db/praktika-4#kriterii-i-shkala",
      "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
    }
  ],
  "draft_id": "drf_26b1921da5bc",
  "drafts": [
    {
      "id": "drf_26b1921da5bc",
      "kind": "feedback",
      "title": "Отзыв: ivanov-practice4.sql",
      "version": 1
    }
  ],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": {
    "draft_id": "drf_26b1921da5bc",
    "submission_id": "sub_43d46b567113",
    "points": 3,
    "maximum": 10,
    "criteria": [
      {
        "criterion": "INNER JOIN",
        "points": 3,
        "maximum": 3,
        "found": true,
        "fragment": "INNER JOIN customers AS c ON c.id = o.customer_id",
        "advice": null
      },
      {
        "criterion": "LEFT JOIN",
        "points": 0,
        "maximum": 3,
        "found": false,
        "fragment": null,
        "advice": "Начните запрос с customers и присоедините orders через LEFT JOIN."
      },
      {
        "criterion": "Сравнение результатов",
        "points": 0,
        "maximum": 4,
        "found": false,
        "fragment": null,
        "advice": "Добавьте в конце файла комментарий: сравните результаты двух запросов и объясните, почему LEFT JOIN сохраняет клиентов без заказов."
      }
    ]
  }
}

/** E3: two format requirements and the question. */
export const REPLY_E3_CONFLICT: AgentReply = {
  "conversation_id": "cnv_9cf92631a0d6",
  "request_id": "req_4306e46733d0",
  "trace_id": "trc_1a8d5bd82c48",
  "status": "ok",
  "text": "В материалах курса два разных требования к формату сдачи:\n[1] Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи: Сдайте практику 4 одним PDF-файлом practice4.pdf.\n[2] Практика 4. Соединения таблиц (JOIN) — Формат сдачи: Один SQL-файл practice4.sql с двумя запросами.\nКакое считать действующим? Ответьте «первое» или «второе», и я продолжу.\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4-format-pdf#dopolnenie-k-praktike-4-format-sdachi",
          "title": "Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи"
        },
        {
          "anchor": "db/metodichka#obschie-pravila-sdachi-rabot",
          "title": "Методические указания по курсу «Базы данных» — Общие правила сдачи работ"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        },
        {
          "anchor": "db/metodichka#podgotovka-k-praktike-4",
          "title": "Методические указания по курсу «Базы данных» — Подготовка к практике 4"
        },
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "db/praktika-4-format-pdf#dopolnenie-k-praktike-4-format-sdachi",
      "title": "Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи"
    },
    {
      "anchor": "db/praktika-4#format-sdachi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
    }
  ],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** E3 «второе». */
export const REPLY_E3_SECOND: AgentReply = {
  "conversation_id": "cnv_9cf92631a0d6",
  "request_id": "req_0c396c0629cd",
  "trace_id": "trc_1027daed0c06",
  "status": "ok",
  "text": "Действующим вы назвали требование: Практика 4. Соединения таблиц (JOIN) — Формат сдачи.\n\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла. [1]\n\nИсточники:\n[1] Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
  "trace": [
    {
      "tool": "search_course",
      "status": "ok",
      "detail_code": null,
      "sources": [
        {
          "anchor": "db/praktika-4-format-pdf#dopolnenie-k-praktike-4-format-sdachi",
          "title": "Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи"
        },
        {
          "anchor": "db/metodichka#obschie-pravila-sdachi-rabot",
          "title": "Методические указания по курсу «Базы данных» — Общие правила сдачи работ"
        },
        {
          "anchor": "db/praktika-4#format-sdachi",
          "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
        },
        {
          "anchor": "db/metodichka#podgotovka-k-praktike-4",
          "title": "Методические указания по курсу «Базы данных» — Подготовка к практике 4"
        },
        {
          "anchor": "db/praktika-4#intro",
          "title": "Практика 4. Соединения таблиц (JOIN)"
        }
      ]
    }
  ],
  "sources": [
    {
      "anchor": "db/praktika-4#format-sdachi",
      "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
    }
  ],
  "draft_id": null,
  "drafts": [],
  "preview": null,
  "publication": null,
  "offline": true,
  "files": [],
  "review": null
}

/** `GET /api/conversations/{id}/messages` of the S2 conversation. */
export const MESSAGES_S2: MessagesResponse = {
  "messages": [
    {
      "role": "user",
      "content": "Что сдавать по JOIN?",
      "created_at": "2026-12-02T08:00:00+09:00"
    },
    {
      "role": "assistant",
      "content": "Запрос подходит к нескольким курсам: «Анализ данных», «Базы данных». Назовите курс, и я продолжу.\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
      "created_at": "2026-12-02T08:00:00+09:00"
    },
    {
      "role": "user",
      "content": "Анализ данных",
      "created_at": "2026-12-02T08:00:00+09:00"
    },
    {
      "role": "assistant",
      "content": "На занятии объединяем таблицы `orders` и `customers` запросом JOIN и готовим данные для анализа.\n\nЧто сдавать: CSV-файл `join_result.csv` с результатом объединения (столбцы `order_id`, `customer_name`, `city`, `amount`). Сам SQL-запрос сдавать не нужно, проверяется только выгрузка. [1]\n\nИсточники:\n[1] Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN\n\nМодель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.",
      "created_at": "2026-12-02T08:00:00+09:00"
    }
  ]
}

/** `GET /api/conversations` after the walk. */
export const CONVERSATIONS: ConversationsResponse = {
  "conversations": [
    {
      "id": "cnv_9cf92631a0d6",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "В каком формате сдавать практику 4 по базам данных?",
      "messages": 4
    },
    {
      "id": "cnv_4daf46a4925b",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "Проверь работу по практике 4 для ИС-21",
      "messages": 2
    },
    {
      "id": "cnv_02992b7ceb8b",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "Сделай слайды по JOIN для ИС-21",
      "messages": 2
    },
    {
      "id": "cnv_aa758a6b1eb3",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "Подготовь план занятия и задание по JOIN для ИС-21",
      "messages": 18
    },
    {
      "id": "cnv_15e0dc4d6c2e",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "Что сдавать по JOIN?",
      "messages": 4
    },
    {
      "id": "cnv_6bba96404491",
      "created_at": "2026-12-02T08:00:00+09:00",
      "title": "Что у меня сегодня?",
      "messages": 2
    }
  ]
}

/** `GET /api/sources?anchor=da/praktikum#tema-4-sql-join`. */
export const SOURCE_DA_TEMA4: Section = {
  "anchor": "da/praktikum#tema-4-sql-join",
  "course_id": "da",
  "document_slug": "praktikum",
  "document_title": "Практикум по курсу «Анализ данных»",
  "section_title": "Тема 4. SQL JOIN",
  "text": "На занятии объединяем таблицы `orders` и `customers` запросом JOIN и готовим данные для анализа.\n\nЧто сдавать: CSV-файл `join_result.csv` с результатом объединения (столбцы `order_id`, `customer_name`, `city`, `amount`). Сам SQL-запрос сдавать не нужно, проверяется только выгрузка.\n\nКритерии: файл открывается, столбцы названы как в задании, число строк совпадает с эталоном."
}

/** `GET /api/drafts/{id}` of the S5 assignment at the end of the walk (version 3). */
export const DRAFT_S5: Draft = {
  "id": "drf_69d00a5885ba",
  "teacher_id": "teacher-demo",
  "course_id": "db",
  "kind": "assignment",
  "current": {
    "draft_id": "drf_69d00a5885ba",
    "version": 3,
    "group_id": "ИС-21",
    "title": "Практика 4. Соединения таблиц (JOIN)",
    "body": "Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nТребование назвать файл по фамилии\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.",
    "deadline": "2026-12-06T18:00:00+09:00",
    "sources": [
      {
        "anchor": "db/praktika-4#zadanie",
        "title": "Практика 4. Соединения таблиц (JOIN) — Задание"
      },
      {
        "anchor": "db/praktika-4#format-sdachi",
        "title": "Практика 4. Соединения таблиц (JOIN) — Формат сдачи"
      },
      {
        "anchor": "db/praktika-4#kriterii-i-shkala",
        "title": "Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
      }
    ],
    "content_hash": "54c71138d051716a4eaaa30841cc2d3e9ad870be1228348ef50fce7816eaa7c7",
    "created_at": "2026-12-02T08:00:00+09:00"
  },
  "created_at": "2026-12-02T08:00:00+09:00",
  "updated_at": "2026-12-02T08:00:00+09:00"
}

/** `GET /api/publications` after S7. */
export const PUBLICATIONS_S7: PublicationsResponse = {
  "publications": [
    {
      "id": "pub_5ec2f161f3fc",
      "preview_id": "prv_a86c3a0b9c7d",
      "draft_id": "drf_69d00a5885ba",
      "version": 3,
      "kind": "assignment",
      "course_id": "db",
      "group_id": "ИС-21",
      "title": "Практика 4. Соединения таблиц (JOIN)",
      "body": "Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`).\n2. LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.\n\nДобавьте пояснение: сравните результаты двух запросов и объясните, почему число строк различается.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Задание\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием в конце того же файла.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n\nКритерии и шкала\nМаксимум — 10 баллов, шкала 6 + 4:\n\n- 6 баллов — два запроса: 3 балла за корректный INNER JOIN и 3 балла за корректный LEFT JOIN.\n- 4 балла — пояснение: сравнение результатов INNER JOIN и LEFT JOIN.\nИсточник: Практика 4. Соединения таблиц (JOIN) — Критерии и шкала\n\nТребование назвать файл по фамилии\n\nПредложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания.",
      "deadline": "2026-12-06T18:00:00+09:00",
      "teacher_id": "teacher-demo",
      "published_at": "2026-12-02T08:00:00+09:00"
    }
  ],
  "total": 1
}

/** `POST /api/submissions` of the sample work pasted as text. */
export const SUBMISSION_UPLOADED: SubmissionInfo = {
  "id": "sub_43d46b567113",
  "name": "ivanov-practice4.sql",
  "size": 117,
  "created_at": "2026-12-02T08:00:00+09:00"
}
