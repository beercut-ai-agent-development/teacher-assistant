import json
from dataclasses import replace
from datetime import datetime

import pytest

from app.agent import plan as plan_module
from app.agent.plan import (
    PLAN_REPAIR_PROMPT,
    PLAN_RESPONSE_FORMAT,
    PLAN_RULES,
    PlannerContext,
    TurnPlan,
    asks_to_add,
    asks_to_create,
    build_planner_messages,
    first_json_object,
    ground_plan,
    make_plan,
    match_course,
    match_side,
    replacement_request,
)
from app.agent.prompts import CurrentDraft
from app.clock import TZ
from app.llm.client import LLMError, LLMResponse, ScriptedLLM
from tests.helpers import PLAN_DEFAULTS

NOW = datetime(2026, 12, 2, 8, 0, tzinfo=TZ)
COURSES = [("Базы данных", ["ИС-21"]), ("Анализ данных", ["ПИ-22"])]
EMPTY = (
    '{"schedule":"none","search":"","course":"","group":"","make":[],'
    '"edit":false,"deadline":"","publish":false}'
)
FIELDS = ["schedule", "search", "course", "group", "make", "edit", "deadline", "publish"]
DRAFT = CurrentDraft(
    id="d1",
    kind="задание",
    course="Базы данных",
    group="ИС-21",
    version=1,
    title="Секретный заголовок",
    deadline=None,
)


def context(*, courses=COURSES, draft=None, previous=()):
    return PlannerContext(now=NOW, courses=courses, draft=draft, previous=previous)


def scripted(*replies):
    return ScriptedLLM([r if isinstance(r, Exception) else LLMResponse(content=r) for r in replies])


def system_text(ctx):
    return build_planner_messages(ctx, "Привет")[0].content


def test_request_carries_rules_context_and_schema():
    llm = scripted(EMPTY)
    make_plan(llm, context(), "Что у меня сегодня?")
    messages, tools = llm.calls[0]
    assert tools is None
    assert len(messages) == 2
    system, user = messages
    assert system.role == "system"
    assert system.content.startswith(PLAN_RULES)
    assert "Сейчас 02.12.2026 08:00, среда." in system.content
    assert (
        "Курсы преподавателя: «Базы данных» (группы: ИС-21); «Анализ данных» (группы: ПИ-22)."
        in system.content
    )
    assert "Текущий черновик: нет." in system.content
    assert user.role == "user"
    assert user.content == "Сообщение: Что у меня сегодня?"
    assert llm.response_formats == [PLAN_RESPONSE_FORMAT]


def test_unconstrained_request_sends_no_schema():
    llm = scripted(EMPTY)
    make_plan(llm, context(), "Что у меня сегодня?", constrained=False)
    assert llm.response_formats == [None]


def test_schema_is_strict_and_requires_every_field():
    assert PLAN_RESPONSE_FORMAT["type"] == "json_schema"
    assert PLAN_RESPONSE_FORMAT["json_schema"]["strict"] is True
    schema = PLAN_RESPONSE_FORMAT["json_schema"]["schema"]
    assert set(schema["required"]) == set(FIELDS)
    assert set(schema["properties"]) == set(FIELDS)
    assert schema["additionalProperties"] is False
    assert schema["properties"]["schedule"]["enum"] == ["none", "today", "tomorrow", "week", "next"]
    assert schema["properties"]["make"]["items"]["enum"] == [
        "lesson_plan",
        "assignment",
        "announcement",
        "slides",
    ]


def test_rules_list_every_field_and_end_with_the_empty_example():
    for name in FIELDS:
        assert f"- {name}:" in PLAN_RULES
    assert PLAN_RULES.endswith(EMPTY)


def test_rules_name_slides_and_show_an_example_before_the_last_one():
    assert (
        "- make: что создать. lesson_plan (план занятия), assignment (домашнее задание),"
        " announcement (объявление), slides (презентация, слайды). Пустой список," in PLAN_RULES
    )
    example = (
        "Сообщение: Сделай слайды по индексам для ЭК-11\n"
        '{"schedule":"next","search":"индексы лекция практика","course":"","group":"ЭК-11",'
        '"make":["slides"],"edit":false,"deadline":"","publish":false}\n'
        "Сообщение: Спасибо!\n"
    )
    assert example in PLAN_RULES
    assert TurnPlan.model_validate({"make": ["slides"]}).make == ["slides"]


@pytest.mark.parametrize(
    ("message", "fields"),
    [
        ("Напиши стих про SQL", {}),
        ("Какая погода в Якутске?", {}),
        ("Придумай 5 вопросов для контрольной по JOIN", {"search": "JOIN"}),
    ],
)
def test_rules_show_creative_asks_that_make_no_draft(message, fields):
    line = json.dumps({**PLAN_DEFAULTS, **fields}, ensure_ascii=False, separators=(",", ":"))
    assert f"Сообщение: {message}\n{line}\n" in PLAN_RULES


def test_context_describes_the_draft_without_its_title():
    text = system_text(context(draft=DRAFT))
    assert "Текущий черновик: задание для группы ИС-21, курс «Базы данных», срок не задан." in text
    assert "Секретный заголовок" not in text

    dated = replace(DRAFT, deadline=datetime(2026, 12, 6, 18, 0, tzinfo=TZ))
    line = next(
        row for row in system_text(context(draft=dated)).splitlines() if "Текущий черновик" in row
    )
    assert line.endswith("срок 06.12.2026 18:00.")

    no_group = replace(DRAFT, group=None)
    assert (
        "Текущий черновик: задание без группы, курс «Базы данных», срок не задан."
        in system_text(context(draft=no_group))
    )


def test_context_without_courses_and_groups():
    assert "Курсы преподавателя: нет доступных курсов." in system_text(context(courses=[]))
    text = system_text(context(courses=[("Базы данных", [])]))
    assert "Курсы преподавателя: «Базы данных»." in text


def test_previous_messages_are_the_last_four_trimmed_to_300():
    text = system_text(context(previous=["m1", "m2", "m3", "m4", "x" * 400]))
    lines = text.splitlines()
    start = lines.index(
        "Предыдущие сообщения преподавателя (уже выполнены, не планируй их заново):"
    )
    assert lines[start + 1 :] == ["- m2", "- m3", "- m4", "- " + "x" * 300]
    assert "- m1" not in lines

    assert (
        "Предыдущие сообщения преподавателя (уже выполнены, не планируй их заново):"
        not in system_text(context(previous=[]))
    )


def test_plan_is_read_from_json_with_text_around():
    reply = '{"schedule":"today","search":" JOIN ","make":["assignment","assignment"]}'
    llm = scripted(f"Вот план: {reply} спасибо")
    plan = make_plan(llm, context(), "Что сдавать по JOIN сегодня?")
    assert plan.schedule == "today"
    assert plan.search == "JOIN"
    assert plan.make == ["assignment"]
    assert plan.course == ""
    assert plan.group == ""
    assert plan.edit is False
    assert plan.deadline == ""
    assert plan.publish is False


def test_null_strings_become_empty():
    llm = scripted('{"schedule":"none","course":null,"deadline":null}')
    plan = make_plan(llm, context(), "Спасибо")
    assert plan.course == ""
    assert plan.deadline == ""


def test_bad_reply_is_repaired_once():
    llm = scripted("не знаю", EMPTY)
    plan = make_plan(llm, context(), "Спасибо")
    assert plan == TurnPlan()
    assert len(llm.calls) == 2
    second, _ = llm.calls[1]
    assert second[-2].role == "assistant"
    assert second[-2].content == "не знаю"
    assert second[-1].role == "user"
    assert second[-1].content == PLAN_REPAIR_PROMPT


def test_invalid_field_value_is_repaired():
    llm = scripted(EMPTY.replace('"none"', '"yesterday"'), EMPTY)
    assert make_plan(llm, context(), "Спасибо") == TurnPlan()
    assert len(llm.calls) == 2


def test_two_bad_replies_raise_bad_response():
    llm = scripted("не знаю", "всё ещё не знаю")
    with pytest.raises(LLMError) as error:
        make_plan(llm, context(), "Спасибо")
    assert error.value.code == "bad_response"
    assert len(llm.calls) == 2


def test_llm_error_propagates():
    failure = LLMError("timeout")
    llm = scripted(failure)
    with pytest.raises(LLMError) as error:
        make_plan(llm, context(), "Спасибо")
    assert error.value is failure
    assert len(llm.calls) == 1


def test_guessed_course_is_dropped():
    plan = TurnPlan(search="JOIN", course="Базы данных")
    assert ground_plan(plan, ["Что сдавать по JOIN?"]).course == ""


def test_named_course_is_kept():
    plan = TurnPlan(search="JOIN", course="Базы данных")
    assert ground_plan(plan, ["Что сдавать по JOIN в курсе Базы данных?"]).course == "Базы данных"
    plan = TurnPlan(search="что сдавать", course="Анализ данных")
    assert ground_plan(plan, ["Что сдавать по анализу данных?"]).course == "Анализ данных"


def test_course_named_in_an_earlier_message_is_kept():
    plan = TurnPlan(search="критерии", course="Анализ данных")
    assert ground_plan(plan, ["А критерии какие?", "Анализ данных"]).course == "Анализ данных"


def test_group_is_kept_only_when_the_teacher_wrote_it():
    plan = TurnPlan(make=["lesson_plan"], group="ИС-21")
    assert ground_plan(plan, ["план для ис-21"]).group == "ИС-21"
    assert ground_plan(plan, ["Опубликуй"]).group == ""


def test_grounding_leaves_other_fields_alone():
    plan = TurnPlan(
        schedule="next",
        search="транзакции",
        course="Базы данных",
        group="ИС-21",
        make=["lesson_plan", "assignment"],
        edit=True,
        deadline="10.12.2026 20:00",
        publish=True,
    )
    grounded = ground_plan(plan, ["Спасибо"])
    assert grounded == plan.model_copy(update={"course": "", "group": ""})


OFFERED = [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Анализ данных", "da"),
        (" анализ данных. ", "da"),
        ("по анализу данных", "da"),
        ("анализ", "da"),
        ("db", "db"),
        ("данных", None),
        ("Что у меня завтра по анализу данных?", None),
        ("", None),
        ("физика", None),
        ("Курс Анализ данных", "da"),
        ("Анализ данных, пожалуйста", "da"),
        ("Давай анализ данных", "da"),
        ("по курсу Анализ данных", "da"),
        ("про анализ данных", "da"),
        ("Не анализ данных", None),
        ("нет, не анализ данных", None),
    ],
)
def test_match_course(text, expected):
    course = match_course(text, OFFERED)
    assert (course["id"] if course is not None else None) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Подготовь задание по агрегации", True),
        ("Напиши объявление для ИС-21", True),
        ("Составь план занятия", True),
        ("Сделай слайды", True),
        ("Срок сдачи 06.12.2026 в 18:00, опубликуй задание", False),
        ("Опубликуй", False),
        ("Измени текст задания: добавь требование назвать файл по фамилии", False),
        ("Что у меня сегодня?", False),
        ("", False),
        ("Нужна практика по JOIN: план пары и домашка", False),
        ("Добавь в задание пункт про оформление кода", False),
        ("Нужно опубликовать задание", False),
        ("Срок нужно поставить 06.12.2026 18:00", False),
        ("Исправь оформление и опубликуй", False),
        ("Сформируй задание по JOIN, срок 06.12.2026 18:00", True),
        ("Подготовь ещё одно задание", True),
        ("Напишите объявление", True),
        ("Опубликуй задание, которое ты подготовил", False),
        ("Задание уже создано, опубликуй", False),
        ("Сделай срок 06.12.2026 18:00", False),
        ("Поставь дедлайн", False),
        ("Какой состав задания по JOIN?", False),  # M1: nouns are not requests
        ("Подготовка к практике 4", False),
        ("Что входит в разработку запроса?", False),
        ("Можешь подготовить задание по JOIN?", True),
        ("Помогите составить план занятия", True),
        # Round 2: a helper word, an infinitive first, the first person plural (R4.2).
        ("Составить 2 вопроса для контрольной по JOIN в базах данных", True),
        ("Нужно придумать 5 вопросов для контрольной по JOIN", True),
        ("Нужно подготовить задание по JOIN для ИС-21", True),
        ("Надо сделать объявление для ИС-21", True),
        ("Хочу создать план занятия по JOIN", True),
        ("Хотела бы составить план занятия", True),
        ("Давай составим задание по JOIN", True),
        ("Подготовим задание по JOIN?", True),
        ("Сделаем слайды по JOIN", True),
        ("Необходимо разработать задание по JOIN", True),
        ("Пожалуйста, подготовь задание", True),
        ("Сделать задание по JOIN", True),
        ("Подготовить план занятия по JOIN для ИС-21", True),
    ],
)
def test_asks_to_create(text, expected):
    assert asks_to_create(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Напиши стих про SQL", True),
        ("Сочини стишок про JOIN", True),
        ("Придумай загадку про индексы", True),
        ("Расскажи анекдот про базы данных", True),
        ("Напиши шутку про NULL", True),
        ("Расскажи историю", True),
        ("Сочините песню о нормализации", True),
        # Round 2: more kinds, a helper with the infinitive, no verb at all.
        ("Сочини четверостишие про SQL", True),
        ("Напиши стихотворение про NULL", True),
        ("Сочини частушку про индексы", True),
        ("Напиши хайку про JOIN", True),
        ("Придумай лимерик про GROUP BY", True),
        ("Напиши оду базам данных", True),
        ("Можешь написать стих про индексы?", True),
        ("Помоги сочинить загадку про JOIN", True),
        ("Стих про LEFT JOIN, пожалуйста", True),
        ("А можно шутку про NULL?", True),
        ("Что такое стихотворный размер?", False),
        ("Можешь написать запрос с LEFT JOIN?", False),
        ("Шутки шутками, а что сдавать по JOIN?", False),  # round 3
        ("Привет! Расскажи анекдот про SQL", True),  # round 3
        ("Придумай 5 вопросов для контрольной по JOIN", False),
        ("Напиши объявление для ИС-21", False),
        ("Что такое стих?", False),
        ("Расскажи про LEFT JOIN", False),
    ],
)
def test_asks_for_a_composition(text, expected):  # R1
    assert plan_module.asks_for_composition(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Какая погода в Якутске?", True),
        ("Какой сейчас курс доллара?", True),
        ("Что нового в новостях?", True),
        ("Какие котировки у Сбербанка?", True),
        ("Большие ли пробки в центре?", True),
        # Round 2: crypto, stocks, temperature, the world today.
        ("Сколько стоит биткоин?", True),
        ("Что там с криптой?", True),
        ("Как сегодня акции Сбера?", True),
        ("Что на бирже?", True),
        ("Какая температура в Якутске?", True),
        ("Какой прогноз на завтра?", True),
        ("Что сегодня в мире?", True),
        ("Какие свежие новости?", True),
        ("Как построить прогноз продаж по временному ряду?", False),
        ("Что такое транзакция?", False),
        # Round 3: a course question with a live-data word is a course question.
        ("Как посчитать среднюю температуру по городам?", False),
        ("Как построить прогноз продаж на неделю?", False),
        ("Что такое криптография?", False),
        ("Какие новости по практике 4?", False),
        ("Как сохранить курс доллара в таблицу?", False),
        ("Какая сейчас температура?", True),
        ("Какой курс у группы ИС-21?", False),
        ("Что сдавать по курсу Базы данных?", False),
    ],
)
def test_asks_live_data(text, expected):  # R5
    assert plan_module.asks_live_data(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("что ты умеешь?", True),
        ("Что ты можешь?", True),
        ("Привет! Что умеешь делать?", True),
        ("Чем можешь помочь?", True),
        ("Какие у тебя возможности?", True),
        ("Что ты умеешь делать со слайдами?", False),
        ("Что можешь сказать про JOIN?", False),
    ],
)
def test_asks_capabilities(text, expected):  # R4
    assert plan_module.asks_capabilities(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("дарова", True),
        ("Привет!", True),
        ("Спасибо большое", True),
        ("Добрый день", True),
        ("расскажи че нибудь", False),
        ("Привет, что у меня завтра?", False),
    ],
)
def test_is_greeting_or_thanks(text, expected):  # I5
    assert plan_module.is_greeting_or_thanks(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Привет! Как настроение?", True),
        ("Здравствуйте, коллега!", True),
        ("Доброе утро, как дела у тебя сегодня?", True),
        ("Спасибо, очень помог с заданием", True),
        ("Благодарю за помощь", True),
        ("Хай", True),
        ("Хайку про JOIN", False),
        ("Привет, расскажи мне подробно про нормализацию баз данных и формы", False),
        ("Расскажи что-нибудь, привет", False),
    ],
)
def test_opens_with_a_greeting(text, expected):  # round 2, item 5
    assert plan_module.opens_with_greeting(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Измени текст задания: добавь требование назвать файл по фамилии", True),
        ("Допиши в конец фразу о ноутбуках", True),
        ("Дополни задание примером", True),
        ("Замени два запроса на три", False),
        ("Опубликуй", False),
        ("Подготовь задание по JOIN", False),
    ],
)
def test_asks_to_add(text, expected):
    assert asks_to_add(text) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Замени в задании practice4.sql на join4.sql", ("practice4.sql", "join4.sql")),
        ("Измени текст: замени «два запроса» на «три запроса».", ("два запроса", "три запроса")),
        ("Поменяй в объявлении аудиторию А-101 на Б-204!", ("аудиторию А-101", "Б-204")),
        ("Исправь `shop` на `store`", ("shop", "store")),
        ("Опубликуй", None),
        ("Замени срок", None),
        ("Добавь пункт про оформление", None),
        ("Замени «два» на «три» и опубликуй", ("два", "три")),
        ("Замени два на три и опубликуй", ("два", "три")),
        ("Замени «ответ на вопрос» на «решение»", ("ответ на вопрос", "решение")),
        ("Замени Иванов на Петров и Сидоров", ("Иванов", "Петров и Сидоров")),
        ("Замени practice4.sql на join4.sql. Спасибо!", ("practice4.sql", "join4.sql")),
        ("Замени `shop` на `store`, затем покажи черновик", ("shop", "store")),
        ('Поменяй "А" на "Б"', ("А", "Б")),
        ("Замени «два» запроса на три", None),
        ("Замени два на три и потом опубликуй", ("два", "три")),
        ("Замени два на три, опубликуй", ("два", "три")),
        ("Замени два на три, а потом опубликуй", ("два", "три")),
        ("Замени Иванов, Петров на Сидоров", ("Иванов, Петров", "Сидоров")),
        ("Замени А на Б, подготовленный текст", ("А", "Б, подготовленный текст")),
        ("Замени А на Б, подготовленный текст, и опубликуй", ("А", "Б, подготовленный текст")),
        ("Замени А на Б, подготовь объявление", ("А", "Б")),
    ],
)
def test_replacement_request(text, expected):
    assert replacement_request(text) == expected


def test_first_json_object_reads_braces_inside_strings_and_nested_objects():
    assert first_json_object('план: {"search": "a {b} c", "x": {"y": 1}} конец') == {
        "search": "a {b} c",
        "x": {"y": 1},
    }


def test_first_json_object_skips_an_unbalanced_start():
    assert first_json_object('{"broken": {"a": 1} ещё {"ok": true}') == {"a": 1}
    assert first_json_object('{ не json } потом {"ok": true}') == {"ok": True}


def test_first_json_object_without_an_object_is_none():
    assert first_json_object("нет объекта") is None
    assert first_json_object("[1, 2]") is None


SIDES = ({"sql"}, {"pdf"})


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("первое", 0),
        ("Второе", 1),
        ("первый", 0),
        ("второй", 1),
        ("первая", 0),
        ("вторая", 1),
        ("1", 0),
        ("2", 1),
        ("[1]", 0),
        ("[2]", 1),
        ("PDF", 1),
        ("pdf", 1),
        ("SQL-файл", 0),
        (".pdf", 1),
        ("второе, пожалуйста", 1),
        ("давай PDF", 1),
        ("пусть будет первое", 0),
        ("второе требование", 1),
        ("CSV", None),
        ("первое или второе", None),
        ("первое, но PDF", None),
        ("не первое", None),
        ("Подготовь задание по JOIN для ИС-21", None),
        ("Что у меня завтра?", None),
        ("", None),
    ],
)
def test_match_side(text, expected):
    assert match_side(text, SIDES) == expected


def test_match_side_needs_a_format_of_exactly_one_side():
    assert match_side("PDF", ({"pdf", "sql"}, {"pdf"})) is None
    assert match_side("SQL", ({"pdf", "sql"}, {"pdf"})) == 0
