"""The assistant as a chat partner: small talk with context, answers beyond the materials,
links only where a section says it, and the course a follow-up keeps."""

import pytest

from app.agent import render
from app.agent.compose import ANSWER_SYSTEM, GENERAL_SYSTEM, SMALL_TALK_SYSTEM
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.llm.client import LLMError
from tests.helpers import ask, make_agent, plan, said

TEACHER = "teacher-demo"
COURSES_LINE = (
    "Курсы преподавателя: «Анализ данных» (группы: ПИ-22); «Базы данных» (группы: ИС-21)."
)
MARK = "[ОБЩИЕ ЗНАНИЯ]"
NORMALIZATION = (
    "Нормализация — это приведение таблиц к нормальным формам, чтобы убрать избыточность"
    " и аномалии обновления."
)
LEFT_JOIN = (
    "LEFT JOIN возвращает все строки левой таблицы, а для строк без пары в правой таблице"
    " её столбцы заполняются значением NULL."
)


def steps(reply):
    return [(s.tool, s.status) for s in reply.trace]


def new_conversation(deps):
    return deps.conversations.create(TEACHER)


# --- small talk -------------------------------------------------------------------------------


def test_small_talk_knows_the_date_and_the_courses(deps):
    agent, llm = make_agent([plan(), said("Привет! Рад слышать.")])
    reply = ask(agent, deps, new_conversation(deps), "дарова")
    assert reply.text == "Привет! Рад слышать." and reply.trace == []
    system = llm.calls[1][0][0]
    assert system.role == "system" and system.content.startswith(SMALL_TALK_SYSTEM)
    assert "Сегодня 02.12.2026, среда." in system.content
    assert COURSES_LINE in system.content
    assert llm.calls[1][0][-1].content == "дарова"


def test_small_talk_sees_both_sides_of_the_conversation_without_sources(deps):
    agent, llm = make_agent(
        [
            plan(search="JOIN", group="ИС-21"),
            said("Нужно написать два запроса к базе shop [1]."),
            plan(),
            said("Пожалуйста!"),
        ]
    )
    cid = new_conversation(deps)
    ask(agent, deps, cid, "Что сдавать по JOIN для ИС-21?")
    ask(agent, deps, cid, "Спасибо")
    request = llm.calls[3][0]
    assert [m.role for m in request] == ["system", "user", "assistant", "user"]
    answer = request[2].content
    assert "Нужно написать два запроса к базе shop." in answer
    assert "Источники" not in answer and "[1]" not in answer
    assert request[3].content == "Спасибо"


def test_a_chat_reply_with_facts_ends_with_the_label(deps):
    story = f"{MARK}\nВ 1970 году Эдгар Кодд описал реляционную модель данных."
    agent, _ = make_agent([plan(), said(story)])
    reply = ask(agent, deps, new_conversation(deps), "расскажи че нибудь")
    assert reply.text == (
        "В 1970 году Эдгар Кодд описал реляционную модель данных.\n\n" + render.GENERAL_KNOWLEDGE
    )
    assert reply.sources == []


def test_a_chat_reply_never_shows_a_citation(deps):
    agent, _ = make_agent([plan(), said("Пожалуйста [1]!")])
    reply = ask(agent, deps, new_conversation(deps), "Спасибо")
    assert reply.text == "Пожалуйста!"


def test_offline_small_talk_stays_canned(deps):
    agent = Agent(llm=OfflineLLM(), registry=build_registry())
    reply = ask(agent, deps, new_conversation(deps), "Привет")
    assert "слайды" in reply.text and render.GENERAL_KNOWLEDGE not in reply.text


# --- nothing in the materials -----------------------------------------------------------------


def test_empty_search_gets_a_general_answer_with_the_label(deps):
    agent, llm = make_agent([plan(search="индекс"), said("Индекс ускоряет поиск строк [2].")])
    reply = ask(agent, deps, new_conversation(deps), "Что такое индекс?")
    assert steps(reply) == [("search_course", "empty")] and len(llm.calls) == 2
    assert reply.text == "\n\n".join(
        [
            render.not_in_materials(None),
            "Индекс ускоряет поиск строк.",
            render.GENERAL_KNOWLEDGE,
            render.ADD_MATERIALS_HINT,
        ]
    )
    assert reply.sources == []
    system = llm.calls[1][0][0].content
    assert system.startswith(GENERAL_SYSTEM) and COURSES_LINE in system
    assert llm.calls[1][0][-1].content == "Что такое индекс?"


def test_empty_search_without_the_model_says_the_model_failed(deps):  # M4
    agent, _ = make_agent([plan(search="квантовая хромодинамика"), LLMError("timeout")])
    reply = ask(agent, deps, new_conversation(deps), "Что есть про квантовую хромодинамику?")
    assert reply.status == "llm_unavailable"
    assert reply.text == "\n\n".join(
        [
            render.materials_empty("квантовая хромодинамика", None),
            render.GENERAL_UNAVAILABLE.format(code="timeout"),
        ]
    )


def test_sections_that_do_not_answer_give_a_labelled_general_answer(deps):
    agent, llm = make_agent(
        [
            plan(search="нормализация базы данных", course="Базы данных"),
            said(f"{MARK} {NORMALIZATION} [1]"),
        ]
    )
    reply = ask(agent, deps, new_conversation(deps), "Что такое нормализация базы данных?")
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == ANSWER_SYSTEM
    assert reply.text == "\n\n".join(
        [
            render.not_in_materials("Базы данных"),
            NORMALIZATION,
            render.GENERAL_KNOWLEDGE,
            render.ADD_MATERIALS_HINT,
        ]
    )
    assert reply.sources == [] and "Источники" not in reply.text


def test_an_answer_the_sections_do_not_support_is_not_called_absent(deps):  # I2
    """The stand's case: no number in the text, and the intro of «Практика 4» was cited. The
    heuristic may reject a paraphrase of a covered topic, so the reply does not say the
    materials lack it: the text stays, labelled."""
    agent, _ = make_agent(
        [plan(search="нормализация базы данных", course="Базы данных"), said(NORMALIZATION)]
    )
    reply = ask(agent, deps, new_conversation(deps), "Что такое нормализация базы данных?")
    assert reply.text == f"{NORMALIZATION}\n\n{render.GENERAL_KNOWLEDGE}"  # round 2: no sources
    assert reply.sources == []


def test_an_uncited_answer_cites_the_section_that_supports_it(deps):  # M8
    """R3.3: the number stands at the end of the sentence the section supports."""
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(LEFT_JOIN)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN?")
    assert [s.anchor for s in reply.sources] == ["db/lekciya-4#left-join"]
    assert reply.text == (
        f"{LEFT_JOIN[:-1]} [1].\n\nИсточники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN"
    )


def test_a_part_the_sections_do_not_answer_is_labelled(deps):
    text = f"{LEFT_JOIN} [1]\n{MARK}\nВ PostgreSQL то же самое пишут как LEFT OUTER JOIN [2]."
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN и как его пишут?")
    assert reply.text == "\n\n".join(
        [
            f"{LEFT_JOIN} [1]",
            "В PostgreSQL то же самое пишут как LEFT OUTER JOIN.",
            render.PARTLY_GENERAL,
            "Источники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN",
        ]
    )
    assert [s.anchor for s in reply.sources] == ["db/lekciya-4#left-join"]


def test_a_citation_the_section_does_not_support_is_dropped(deps):
    text = f"{LEFT_JOIN} [1] Индексы ускоряют выборку из больших таблиц [3]."
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN?")
    assert reply.text.startswith(
        f"{LEFT_JOIN} [1] Индексы ускоряют выборку из больших таблиц.\n\n" + render.PARTLY_GENERAL
    )
    assert [s.anchor for s in reply.sources] == ["db/lekciya-4#left-join"]


def test_a_bare_number_at_the_start_is_not_a_citation(deps):
    text = (
        "[1] GROUP BY объединяет строки с одинаковым customer_id, а HAVING отбирает готовые"
        " группы после группировки."
    )
    agent, _ = make_agent([plan(search="GROUP BY HAVING"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Объясни GROUP BY и HAVING")
    assert reply.text.startswith("GROUP BY объединяет строки")
    assert [s.anchor for s in reply.sources] == ["db/metodichka#praktika-po-agregacii"]


# --- a schedule turn, a follow-up and a creative ask ------------------------------------------


def test_a_schedule_answer_gets_no_materials_line(deps):
    agent, llm = make_agent([plan(schedule="next", search="пары ПИ-22", group="ПИ-22")])
    reply = ask(agent, deps, new_conversation(deps), "когда следующая пара у ПИ-22?")
    assert reply.text.startswith("Ближайшее занятие, курс «Анализ данных», группа ПИ-22:")
    assert "ничего" not in reply.text and len(llm.calls) == 1


def test_a_follow_up_keeps_the_course_of_the_previous_turn(deps):
    agent, llm = make_agent(
        [
            plan(search="формат сдачи практика 4"),
            said("Один SQL-файл practice4.sql с двумя запросами [1]."),
            plan(search="критерии практика 4"),
            said("Максимум 10 баллов, шкала 6 + 4 [1]."),
        ]
    )
    cid = new_conversation(deps)
    first = ask(agent, deps, cid, "Какой формат сдачи практики 4?")
    assert all(s.anchor.startswith("db/") for s in first.sources)
    second = ask(agent, deps, cid, "Какие критерии по практике 4?")
    assert "Запрос подходит к нескольким курсам" not in second.text
    assert second.text.startswith(render.course_kept("Базы данных") + "\n\n")
    assert [s.anchor for s in second.sources] == ["db/praktika-4#kriterii-i-shkala"]
    assert steps(second) == [
        ("search_course", "needs_clarification"),
        ("search_course", "ok"),
    ]
    assert "pending_plan" not in deps.conversations.get_state(cid)


def test_a_fresh_question_still_asks_for_the_course(deps):  # S2
    agent, _ = make_agent([plan(search="что сдавать JOIN")])
    reply = ask(agent, deps, new_conversation(deps), "Что сдавать по JOIN?")
    assert reply.text == render.clarify_course(
        [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]
    )


def test_a_creative_ask_takes_the_course_of_the_best_section(deps):
    agent, llm = make_agent(
        [
            plan(search="JOIN"),
            # [5] is «Практика 4 — Цели»: it names both joins and the rows they return.
            said("1. Чем LEFT JOIN отличается от INNER JOIN по числу строк? [5]"),
        ]
    )
    reply = ask(agent, deps, new_conversation(deps), "Придумай 5 вопросов для контрольной по JOIN")
    assert len(llm.calls) == 2
    assert reply.text.startswith(render.course_taken("Базы данных") + "\n\n")
    assert render.SUGGESTED_WORDING in reply.text
    assert reply.sources and all(s.anchor.startswith("db/") for s in reply.sources)


# --- what goes to the chat whatever the plan says ---------------------------------------------

POEM = (
    "SQL, ты строг и лаконичен:\n"
    "SELECT, FROM и WHERE — привычен\n"
    "твой ритм, и каждая строка\n"
    "находит нужное наверняка."
)


def test_a_poem_is_written_in_the_chat_whatever_the_search(deps):  # R1
    agent, llm = make_agent([plan(search="SQL"), said(f"{MARK}\n{POEM}")])
    reply = ask(agent, deps, new_conversation(deps), "Напиши стих про SQL")
    assert steps(reply) == [] and len(llm.calls) == 2
    assert llm.calls[1][0][0].content.startswith(SMALL_TALK_SYSTEM)
    assert reply.text == f"{POEM}\n\n{render.GENERAL_KNOWLEDGE}"


def test_the_answer_prompt_asks_to_do_what_is_asked():  # R1
    assert "выполни саму просьбу, а не объясняй тему" in ANSWER_SYSTEM


def test_what_can_you_do_gets_the_server_text(deps):  # R4
    agent, llm = make_agent([plan(search="возможности ассистента")])
    reply = ask(agent, deps, new_conversation(deps), "что ты умеешь?")
    assert reply.text == render.CAPABILITIES
    assert steps(reply) == [] and len(llm.calls) == 1


def test_live_data_goes_to_the_chat_without_the_hint(deps):  # R5
    text = (
        "Доступа в интернет у меня нет, поэтому погоду в Якутске подсказать не могу."
        " Зато могу показать расписание или найти ответ в материалах курса."
    )
    agent, llm = make_agent([plan(search="погода Якутск"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Какая погода в Якутске?")
    assert steps(reply) == [] and llm.calls[1][0][0].content.startswith(SMALL_TALK_SYSTEM)
    assert reply.text.startswith(text)
    assert render.ADD_MATERIALS_HINT not in reply.text
    assert render.not_in_materials(None) not in reply.text


# --- what the reply never shows ---------------------------------------------------------------


def test_a_general_answer_drops_a_line_that_restates_the_materials(deps):  # R2
    """The stand's raw reply: the general answer, then «[1] В материалах нет …»."""
    text = f"{MARK} {NORMALIZATION}\n\n[1] В материалах нет информации о нормализации базы данных."
    agent, _ = make_agent(
        [plan(search="нормализация базы данных", course="Базы данных"), said(text)]
    )
    reply = ask(agent, deps, new_conversation(deps), "Что такое нормализация базы данных?")
    assert reply.text == "\n\n".join(
        [
            render.not_in_materials("Базы данных"),
            NORMALIZATION,
            render.GENERAL_KNOWLEDGE,
            render.ADD_MATERIALS_HINT,
        ]
    )


def test_section_headings_and_their_commentary_are_dropped(deps):  # R2
    text = (
        f"{LEFT_JOIN} [1]\n\n"
        "Лекция 4. Соединения таблиц — LEFT JOIN\n"
        "В этом разделе объясняется, как LEFT JOIN сохраняет все строки левой таблицы.\n\n"
        "**Лекция 4. Соединения таблиц — Типичные ошибки:**\n"
        "В этом разделе перечислены типичные ошибки при соединении таблиц."
    )
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN?")
    assert reply.text == (
        f"{LEFT_JOIN} [1]\n\nИсточники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN"
    )


def test_the_answer_prompt_does_not_ask_to_list_the_sections():  # R2
    assert "Не перечисляй разделы и не комментируй их" in ANSWER_SYSTEM


def test_a_citation_of_several_numbers(deps):  # R3
    """«[1, 2]» cites sections 1 and 2; section 2 does not say it. (A bracket with a number of
    no section is no citation: round 2, item 6.)"""
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(f"{LEFT_JOIN[:-1]} [1, 2].")])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN?")
    assert reply.text == (
        f"{LEFT_JOIN[:-1]} [1].\n\nИсточники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN"
    )


def test_blank_lines_never_pile_up(deps):  # R6
    text = (
        f"{MARK}\nКодд описал реляционную модель, и с тех пор SQL стал общим языком баз данных."
        "\n\n\n\nСегодня на нём пишут запросы почти во всех реляционных базах."
        "\n\n```sql\nSELECT 1;\n\n\nSELECT 2;\n```"
    )
    agent, _ = make_agent([plan(), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "расскажи про SQL")
    assert reply.text == "\n\n".join(
        [
            "Кодд описал реляционную модель, и с тех пор SQL стал общим языком баз данных.",
            "Сегодня на нём пишут запросы почти во всех реляционных базах.",
            "```sql\nSELECT 1;\n\n\nSELECT 2;\n```",
            render.GENERAL_KNOWLEDGE,
        ]
    )


def test_code_in_a_chat_reply_keeps_its_brackets(deps):  # I6
    code = "Вот пример:\n```python\nrow = rows[1]\nprint(row[0])\n```\nТак берётся вторая строка."
    agent, _ = make_agent([plan(), said(f"{MARK}\n{code}")])
    reply = ask(agent, deps, new_conversation(deps), "Покажи на питоне, как взять вторую строку")
    assert reply.text == f"{code}\n\n{render.GENERAL_KNOWLEDGE}"


# --- what a cited answer says beyond its sections ---------------------------------------------

AGGREGATION = "db/metodichka#praktika-po-agregacii"


def test_an_uncited_sentence_of_a_cited_answer_gets_the_label(deps):  # C1
    text = (
        "GROUP BY объединяет строки с одинаковым `customer_id`, а `COUNT(*)` считает заказы"
        " в группе [1]. Условие в `WHERE` отбирает строки до группировки, а `HAVING` — готовые"
        " группы [1]. Кроме того, HAVING можно использовать с любыми агрегатными функциями,"
        " например AVG или MAX, а в стандарте SQL он допустим и без GROUP BY."
    )
    agent, _ = make_agent([plan(search="GROUP BY HAVING"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Объясни GROUP BY и HAVING")
    assert render.PARTLY_GENERAL in reply.text
    assert [s.anchor for s in reply.sources] == [AGGREGATION]


def test_a_claim_on_the_course_words_alone_loses_its_citation(deps):  # I1
    """«Нормализация … таблицах [1]» shares only title and course words with the intro of
    «Практика 4»: the number goes, the text stays labelled."""
    text = (
        "Нормализация базы данных — это процесс организации данных в таблицах, чтобы данные"
        " не дублировались [1]. Обычно выделяют первую, вторую и третью нормальные формы."
    )
    agent, _ = make_agent(
        [plan(search="нормализация базы данных", course="Базы данных"), said(text)]
    )
    reply = ask(agent, deps, new_conversation(deps), "Что такое нормализация базы данных?")
    assert reply.sources == [] and "[1]" not in reply.text
    assert reply.text.endswith(render.GENERAL_KNOWLEDGE)  # round 2: no sources remain
    assert render.not_in_materials("Базы данных") not in reply.text


def test_a_deadline_question_gets_no_general_guess(deps):  # I3, S4
    text = (
        f"{MARK}\nОбычно практическую работу сдают в течение недели после занятия,"
        " то есть к следующей паре."
    )
    agent, _ = make_agent([plan(search="срок сдачи практика", group="ИС-21"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Какой дедлайн практики для ИС-21?")
    assert reply.text == render.DEADLINE_ABSENT


def test_a_deadline_the_materials_lack_is_not_asked_of_the_model(deps):  # I3
    agent, llm = make_agent([plan(search="квантовая хромодинамика")])
    reply = ask(agent, deps, new_conversation(deps), "Когда дедлайн по квантовой хромодинамике?")
    assert reply.text == render.materials_empty("квантовая хромодинамика", None)
    assert len(llm.calls) == 1


def test_general_text_never_gives_a_score(deps):  # I3
    text = (
        f"{LEFT_JOIN} [1]\n{MARK}\nОбычно за такой запрос ставят 3 балла из 10.\n"
        "В PostgreSQL то же самое пишут как LEFT OUTER JOIN."
    )
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN и как его оценивают?")
    assert reply.text == "\n\n".join(
        [
            f"{LEFT_JOIN} [1]",
            "В PostgreSQL то же самое пишут как LEFT OUTER JOIN.",
            render.PARTLY_GENERAL,
            "Источники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN",
        ]
    )


# --- dates and the label in the chat ----------------------------------------------------------


def test_a_chat_reply_with_an_invented_date_is_withheld(deps):  # I4
    text = (
        f"{MARK}\nКстати, не забудьте: срок сдачи практики 4 у ИС-21 — 05.12.2026 в 18:00."
        " А ещё интересный факт: SQL придумали в IBM в 1970-х."
    )
    agent, _ = make_agent([plan(), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "расскажи че нибудь")
    assert reply.text == render.DATE_GUARD_CHAT


def test_a_general_answer_with_an_invented_date_is_withheld(deps):  # I4
    text = "Индекс ускоряет поиск строк. Пересдача по этой теме будет 10.12.2026."
    agent, _ = make_agent([plan(search="индекс"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое индекс?")
    assert reply.text == f"{render.not_in_materials(None)}\n\n{render.DATE_GUARD_CHAT}"


def test_the_chat_prompt_does_not_invite_schedule_talk():  # I4, M11
    assert "только чтобы ты понимал, какие предметы ведёт преподаватель" in SMALL_TALK_SYSTEM
    assert "не говори о занятиях, сроках" in SMALL_TALK_SYSTEM
    assert "Твои прошлые ответы в истории могут цитировать материалы" in SMALL_TALK_SYSTEM
    assert "в этом разговоре у тебя нет" not in SMALL_TALK_SYSTEM


def test_a_chat_reply_without_the_mark_is_labelled_too(deps):  # I5, R7
    story = (
        "В 1979 году вышла VisiCalc — первая программа электронных таблиц, и именно она"
        " сделала персональный компьютер нужным в офисе."
    )
    agent, _ = make_agent([plan(), said(story)])
    reply = ask(agent, deps, new_conversation(deps), "расскажи че нибудь")
    assert reply.text == f"{story}\n\n{render.GENERAL_KNOWLEDGE}"


def test_a_mark_the_model_wrote_its_own_way_never_shows(deps):  # I5
    text = "ОБЩИЕ ЗНАНИЯ\n[ОБЩИЕ_ЗНАНИЯ: Индекс ускоряет поиск строк.]"
    agent, _ = make_agent([plan(), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Зачем нужен индекс в базе данных?")
    assert reply.text == f"Индекс ускоряет поиск строк.\n\n{render.GENERAL_KNOWLEDGE}"


# --- the remembered course ----------------------------------------------------------------------

DB_AND_DA = [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]


def test_a_course_is_kept_for_the_next_turn_only(deps):  # I7
    agent, _ = make_agent(
        [
            plan(search="задание практика 4", group="ИС-21"),
            said("Студенты пишут два запроса к базе shop [1]."),
            plan(),
            said("Пожалуйста!"),
            plan(search="что сдавать JOIN"),
        ]
    )
    cid = new_conversation(deps)
    ask(agent, deps, cid, "Что делают на практике 4 у ИС-21?")
    ask(agent, deps, cid, "Спасибо")
    reply = ask(agent, deps, cid, "Что сдавать по JOIN?")  # S2
    assert reply.text == render.clarify_course(DB_AND_DA)


def test_a_guessed_course_is_not_kept(deps):  # I7
    agent, _ = make_agent(
        [
            plan(search="JOIN"),
            said("1. Чем LEFT JOIN отличается от INNER JOIN по числу строк? [1]"),
            plan(search="что сдавать JOIN"),
        ]
    )
    cid = new_conversation(deps)
    first = ask(agent, deps, cid, "Придумай 5 вопросов для контрольной по JOIN")
    assert first.text.startswith(render.course_taken("Базы данных"))
    reply = ask(agent, deps, cid, "Что сдавать по JOIN?")  # S2
    assert reply.text == render.clarify_course(DB_AND_DA)


# --- a schedule turn with a question --------------------------------------------------------------


def test_a_question_beside_the_schedule_is_still_answered(deps):  # M2
    agent, llm = make_agent(
        [plan(schedule="tomorrow", search="нормализация", group="ИС-21"), said(NORMALIZATION)]
    )
    reply = ask(
        agent, deps, new_conversation(deps), "Что у ИС-21 завтра и что почитать про нормализацию?"
    )
    assert len(llm.calls) == 2
    assert reply.text.endswith(
        "\n\n".join(
            [
                render.not_in_materials("Базы данных"),
                NORMALIZATION,
                render.GENERAL_KNOWLEDGE,
                render.ADD_MATERIALS_HINT,
            ]
        )
    )


# --- round 2 ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "turn_plan"),
    [
        (
            "Когда следующая лекция у ПИ-22?",
            plan(schedule="next", search="лекция ПИ-22", group="ПИ-22"),
        ),
        (
            "Какой предмет у ИС-21 завтра?",
            plan(schedule="tomorrow", search="предмет ИС-21", group="ИС-21"),
        ),
        (
            "В какой аудитории завтра пара у ИС-21?",
            plan(schedule="tomorrow", search="аудитория пара ИС-21", group="ИС-21"),
        ),
        (
            "Во сколько начинается завтра пара у ИС-21?",
            plan(schedule="tomorrow", search="начало пары ИС-21", group="ИС-21"),
        ),
        (
            "Когда следующий семинар у ПИ-22 и в каком кабинете?",
            plan(schedule="next", search="семинар кабинет время ПИ-22", group="ПИ-22"),
        ),
    ],
)
def test_a_schedule_question_shows_only_the_schedule(deps, text, turn_plan):  # round 2, item 1
    agent, llm = make_agent([turn_plan])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert len(llm.calls) == 1 and reply.status == "ok" and reply.sources == []
    assert [s.tool for s in reply.trace] == ["get_schedule"]
    assert render.ADD_MATERIALS_HINT not in reply.text


def test_an_offline_schedule_question_is_no_failure(deps):  # round 2, item 1
    agent = Agent(llm=OfflineLLM(), registry=build_registry())
    reply = ask(agent, deps, new_conversation(deps), "Когда следующая лекция у ПИ-22?")
    assert reply.status == "ok" and render.ADD_MATERIALS_HINT not in reply.text


QUESTIONS = (
    "1. Какие строки возвращает INNER JOIN, если условие соединения выполнено в обеих таблицах?"
    " [4]\n2. Какие строки попадают в результат каждого вида соединения INNER JOIN и LEFT JOIN?"
    " [5]"
)


@pytest.mark.parametrize(
    "text",
    [
        "Составить 2 вопроса для контрольной по JOIN в базах данных",
        "Нужно придумать 2 вопроса для контрольной по JOIN в базах данных",
        "Давай составим 2 вопроса для контрольной по JOIN в базах данных",
    ],
)
def test_a_request_in_other_words_keeps_the_suggestion_label(deps, text):  # round 2, item 2
    agent, _ = make_agent([plan(search="JOIN", course="Базы данных"), said(QUESTIONS)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert render.SUGGESTED_WORDING in reply.text and reply.sources


FORMAT_PLAN = {"search": "формат сдачи практика 4", "course": "Базы данных"}
FORMAT_QUESTION = "Какой формат сдачи практики 4 по базам данных?"


@pytest.mark.parametrize(
    "text",
    [
        "В данном разделе сказано, что работа сдаётся одним SQL-файлом practice4.sql с двумя"
        " запросами, а пояснение пишется комментарием в конце файла [2].",
        "Этот раздел описывает формат сдачи: один SQL-файл practice4.sql с двумя запросами [2].\n"
        "Пояснение оформляется комментарием в конце того же файла [2].",
    ],
)
def test_a_cited_remark_on_a_section_stays(deps, text):  # round 2, item 3
    agent, _ = make_agent([plan(**FORMAT_PLAN), said(text)])
    reply = ask(agent, deps, new_conversation(deps), FORMAT_QUESTION)
    assert reply.status == "ok" and "practice4.sql" in reply.text
    assert [s.anchor for s in reply.sources] == ["db/praktika-4#format-sdachi"]
    assert "Модель сейчас недоступна" not in reply.text


def test_a_reply_that_only_talks_about_sections_shows_them(deps):  # round 2, item 3
    text = (
        "Практика 4. Соединения таблиц (JOIN) — Формат сдачи\n"
        "В этом разделе описан формат сдачи практики."
    )
    agent, _ = make_agent([plan(**FORMAT_PLAN), said(text)])
    reply = ask(agent, deps, new_conversation(deps), FORMAT_QUESTION)
    assert reply.status == "ok" and reply.text.startswith(render.RETELLING_EMPTY_NOTE)
    assert "Модель сейчас недоступна" not in reply.text and reply.sources


def with_a_dated_deadline(deps):
    deps.materials.put_document(
        course_id="db",
        slug="grafik",
        title="График сдачи",
        kind="lecture",
        markdown="# График сдачи\n\n## Срок сдачи практики 4\n\n"
        "Срок сдачи практики 4 для ИС-21 — 15.12.2026 до 18:00.\n",
    )


DATED_PLAN = {"search": "срок сдачи практика 4", "course": "Базы данных"}
DATED_QUESTION = "Какой срок сдачи практики 4 в базах данных?"


@pytest.mark.parametrize("text", [f"{MARK}\nОбычно практику сдают через неделю.", "[1]"])
def test_a_deadline_reply_with_nothing_left_shows_the_sections(deps, text):  # round 2, item 4
    with_a_dated_deadline(deps)
    agent, _ = make_agent([plan(**DATED_PLAN), said(text)])
    reply = ask(agent, deps, new_conversation(deps), DATED_QUESTION)
    assert reply.status == "ok" and "15.12.2026" in reply.text and reply.sources
    assert "неделю" not in reply.text


@pytest.mark.parametrize(
    "text",
    [
        MARK,
        f"{MARK}\nОбычно практику сдают через неделю.",
        "[1]",
        "[1] [2]",
        "Практика 4. Соединения таблиц (JOIN) — Формат сдачи",
        "В этом разделе описан формат сдачи.",
        "Обычно практику сдают через неделю.",
    ],
)
@pytest.mark.parametrize(
    ("question", "turn_plan"),
    [
        (DATED_QUESTION, DATED_PLAN),
        (FORMAT_QUESTION, FORMAT_PLAN),
        ("Какой дедлайн практики для ИС-21?", {"search": "срок сдачи практика", "group": "ИС-21"}),
        ("Что такое нормализация базы данных?", {"search": "нормализация базы данных"}),
        ("Привет", {}),
    ],
)
@pytest.mark.parametrize("dated", [False, True])
def test_no_reply_is_ever_empty(deps, text, question, turn_plan, dated):  # round 2, item 4
    if dated:
        with_a_dated_deadline(deps)
    agent, _ = make_agent([plan(**turn_plan), said(text)])
    reply = ask(agent, deps, new_conversation(deps), question)
    assert reply.text.strip()


@pytest.mark.parametrize(
    ("text", "answer"),
    [
        (
            "Привет! Как настроение?",
            "Привет! Настроение отличное, готов помогать. Могу показать расписание, найти ответ"
            " в материалах или подготовить черновик.",
        ),
        (
            "Здравствуйте, коллега!",
            "Здравствуйте! Рада вас видеть. Чем могу помочь сегодня: расписание, материалы курса"
            " или новый черновик?",
        ),
    ],
)
def test_a_short_greeting_gets_no_label(deps, text, answer):  # round 2, item 5
    agent, _ = make_agent([plan(), said(answer)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert reply.text == answer


@pytest.mark.parametrize(
    "answer",
    [
        "Привет! " + "Индекс ускоряет поиск строк в большой таблице базы данных. " * 6,
        f"{MARK}\nПривет! Индекс ускоряет поиск строк в большой таблице.",
    ],
)
def test_a_long_or_marked_reply_to_a_greeting_is_labelled(deps, answer):  # round 2, item 5
    agent, _ = make_agent([plan(), said(answer)])
    reply = ask(agent, deps, new_conversation(deps), "Привет! Как настроение?")
    assert reply.text.endswith(render.GENERAL_KNOWLEDGE)


@pytest.mark.parametrize(
    "text",
    [
        "Привет, что такое индекс?",
        "Здравствуйте! Объясни, зачем нужен индекс",
        "Привет, почему индекс ускоряет поиск?",
    ],
)
def test_a_question_after_a_greeting_is_no_greeting(deps, text):  # round 3, concern 4
    answer = (
        "Индекс — это структура данных, которая ускоряет поиск строк в большой таблице базы данных."
    )
    agent, _ = make_agent([plan(), said(answer)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert reply.text.endswith(render.GENERAL_KNOWLEDGE)


def test_a_deadline_answer_keeps_only_what_the_sections_say(deps):  # round 2, I3 / S4
    text = (
        "Срок сдачи практической работы назначает преподаватель при публикации задания [1]."
        " Обычно на выполнение дают неделю после занятия."
    )
    agent, _ = make_agent([plan(search="срок сдачи практика", group="ИС-21"), said(text)])
    reply = ask(agent, deps, new_conversation(deps), "Какой дедлайн практики для ИС-21?")
    assert reply.text.startswith(render.DEADLINE_ABSENT)
    assert "неделю" not in reply.text and render.PARTLY_GENERAL not in reply.text
    assert "назначает преподаватель при публикации задания [1]." in reply.text


@pytest.mark.parametrize(
    ("text", "search"),
    [
        ("Сочини четверостишие про SQL", "SQL"),
        ("Можешь написать стих про индексы?", "индексы"),
        ("Стих про LEFT JOIN, пожалуйста", "LEFT JOIN"),
        ("Напиши хайку про JOIN", "JOIN"),
    ],
)
def test_every_creative_ask_goes_to_the_chat(deps, text, search):  # round 2, R1
    agent, llm = make_agent([plan(search=search), said(POEM)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert steps(reply) == [] and reply.sources == []
    assert llm.calls[1][0][0].content.startswith(SMALL_TALK_SYSTEM)
    assert reply.text == f"{POEM}\n\n{render.GENERAL_KNOWLEDGE}"


NO_INTERNET = (
    "К сожалению, у меня нет доступа к интернету, поэтому подсказать это не могу. Могу показать"
    " расписание или найти ответ в материалах курса."
)


@pytest.mark.parametrize(
    ("text", "search"),
    [("Сколько стоит биткоин?", "биткоин"), ("Какая температура в Якутске?", "температура")],
)
def test_more_live_data_goes_to_the_chat(deps, text, search):  # round 2, R5
    agent, llm = make_agent([plan(search=search), said(NO_INTERNET)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert steps(reply) == [] and llm.calls[1][0][0].content.startswith(SMALL_TALK_SYSTEM)
    assert render.ADD_MATERIALS_HINT not in reply.text


@pytest.mark.parametrize(
    "said_text",
    [
        "[Общие знания] — Индекс ускоряет поиск строк в большой таблице базы данных.",
        "«ОБЩИЕ ЗНАНИЯ»\nИндекс ускоряет поиск строк в большой таблице базы данных.",
        "ОБЩИЕ ЗНАНИЯ. Индекс ускоряет поиск строк в большой таблице базы данных.",
        "[ОБЩИЕ ЗНАНИЯ]. Индекс ускоряет поиск строк в большой таблице базы данных.",
    ],
)
def test_a_mark_in_any_dress_never_shows(deps, said_text):  # round 2, I5
    agent, _ = make_agent([plan(), said(said_text)])
    reply = ask(agent, deps, new_conversation(deps), "Расскажи про индексы")
    assert reply.text == (
        "Индекс ускоряет поиск строк в большой таблице базы данных.\n\n" + render.GENERAL_KNOWLEDGE
    )


def test_a_chain_of_follow_ups_keeps_the_course(deps):  # round 2, concern 4
    agent, _ = make_agent(
        [
            plan(search="формат сдачи практика 4", course="Базы данных"),
            said("Один SQL-файл practice4.sql с двумя запросами [2]."),
            plan(search="критерии практика 4 JOIN"),
            said("Максимум — 10 баллов по шкале 6 + 4 [1]."),
            plan(search="что сдавать JOIN"),
            said("Один SQL-файл practice4.sql с двумя запросами [1]."),
        ]
    )
    cid = new_conversation(deps)
    ask(agent, deps, cid, FORMAT_QUESTION)
    second = ask(agent, deps, cid, "Какие критерии по JOIN?")
    assert second.text.startswith(render.course_kept("Базы данных"))
    third = ask(agent, deps, cid, "А что сдавать по JOIN?")
    assert third.text.startswith(render.course_kept("Базы данных"))


def test_a_failed_turn_keeps_the_course(deps):  # round 2, item 8
    agent, _ = make_agent(
        [
            plan(search="формат сдачи практика 4", course="Базы данных"),
            said("Один SQL-файл practice4.sql с двумя запросами [2]."),
            LLMError("timeout"),
            plan(search="что сдавать JOIN"),
            said("Один SQL-файл practice4.sql с двумя запросами [1]."),
        ]
    )
    cid = new_conversation(deps)
    ask(agent, deps, cid, FORMAT_QUESTION)
    failed = ask(agent, deps, cid, "Какие критерии по JOIN?")
    assert failed.status == "llm_unavailable"
    reply = ask(agent, deps, cid, "Что сдавать по JOIN?")
    assert reply.text.startswith(render.course_kept("Базы данных"))


# --- round 3 ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "search"),
    [
        ("Как посчитать среднюю температуру по городам?", "средняя температура по городам"),
        ("Как построить прогноз продаж на неделю?", "прогноз продаж неделя"),
        ("Что такое криптография?", "криптография"),
        ("Какие новости по практике 4?", "новости практика 4"),
        ("Шутки шутками, а что сдавать по JOIN?", "что сдавать JOIN"),
    ],
)
def test_a_course_question_with_a_chat_word_is_searched(deps, text, search):  # round 3, item 1
    agent, _ = make_agent([plan(search=search), said("Ответ.")])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert [s.tool for s in reply.trace][:1] == ["search_course"]


@pytest.mark.parametrize(
    ("text", "turn_plan", "answer"),
    [
        (
            "Привет! Расскажи анекдот про SQL",
            {},
            "Привет! Почему SQL-запрос грустит? Потому что у него нет JOIN-а с друзьями.",
        ),
        (
            "Напиши хайку про JOIN",
            {"search": "JOIN"},
            "Две таблицы ждут —\nлевая не теряет\nни строки своей.",
        ),
    ],
)
def test_written_text_is_always_labelled(deps, text, turn_plan, answer):  # round 3, item 2
    agent, _ = make_agent([plan(**turn_plan), said(answer)])
    reply = ask(agent, deps, new_conversation(deps), text)
    assert reply.text == f"{answer}\n\n{render.GENERAL_KNOWLEDGE}"


def test_quoted_words_in_a_chat_reply_stay(deps):  # round 3, item 3
    answer = "Это так называемые «общие знания». Они нужны всем, кто работает с данными."
    agent, _ = make_agent([plan(), said(answer)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое общие знания?")
    assert reply.text == f"{answer}\n\n{render.GENERAL_KNOWLEDGE}"
