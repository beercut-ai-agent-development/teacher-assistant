"""The assistant as a chat partner: small talk with context, answers beyond the materials,
links only where a section says it, and the course a follow-up keeps."""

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


def test_empty_search_without_the_model_keeps_the_server_text(deps):
    agent, _ = make_agent([plan(search="квантовая хромодинамика"), LLMError("timeout")])
    reply = ask(agent, deps, new_conversation(deps), "Что есть про квантовую хромодинамику?")
    assert reply.status == "llm_unavailable"
    assert reply.text == render.materials_empty("квантовая хромодинамика", None)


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


def test_an_uncited_answer_the_sections_do_not_support_is_general(deps):
    """The stand's case: no number in the text, and the intro of «Практика 4» was cited."""
    agent, _ = make_agent(
        [plan(search="нормализация базы данных", course="Базы данных"), said(NORMALIZATION)]
    )
    reply = ask(agent, deps, new_conversation(deps), "Что такое нормализация базы данных?")
    assert reply.text.startswith(render.not_in_materials("Базы данных") + "\n\n")
    assert render.GENERAL_KNOWLEDGE in reply.text and reply.sources == []


def test_an_uncited_answer_cites_the_section_that_supports_it(deps):
    agent, _ = make_agent([plan(search="LEFT JOIN"), said(LEFT_JOIN)])
    reply = ask(agent, deps, new_conversation(deps), "Что такое LEFT JOIN?")
    assert [s.anchor for s in reply.sources] == ["db/lekciya-4#left-join"]
    assert reply.text == f"{LEFT_JOIN}\n\nИсточники:\n[1] Лекция 4. Соединения таблиц — LEFT JOIN"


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
            said("1. Чем LEFT JOIN отличается от INNER JOIN по числу строк? [1]"),
        ]
    )
    reply = ask(agent, deps, new_conversation(deps), "Придумай 5 вопросов для контрольной по JOIN")
    assert len(llm.calls) == 2
    assert reply.text.startswith(render.course_taken("Базы данных") + "\n\n")
    assert render.SUGGESTED_WORDING in reply.text
    assert reply.sources and all(s.anchor.startswith("db/") for s in reply.sources)
