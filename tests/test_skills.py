"""The skills: how a good result of a request looks, after the request's own rules."""

import fnmatch
import json
import re
from datetime import date
from pathlib import Path

import pytest

from app.agent import compose
from app.agent.drafting import LessonPlanFields
from app.agent.grounding import named_deadline, stated_dates, stated_times
from app.agent.offline import SMALL_TALK, OfflineLLM
from app.agent.plan import PLAN_RULES
from app.agent.skills import sample_lines, skill
from app.llm.client import ChatMessage, LLMError, LLMResponse, ScriptedLLM
from app.sources.materials import Section
from tests.helpers import ask, make_agent, plan, said

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / "app" / "agent" / "skills"
NAMES = [
    "announcement",
    "assignment",
    "chat",
    "creative",
    "deck",
    "explain",
    "lesson-plan",
    "quiz",
    "review",
    "slide-points",
]
# Every request pays for its prompt, and about 220k tokens are left for the jury.
SKILL_CHARS = 1800
TODAY = date(2026, 12, 2)
DEMO = json.loads((ROOT / "app" / "demo" / "data" / "base.json").read_text())
# The topics of the demo materials: an example on one of them would pass for course material.
DEMO_TOPICS = re.compile(r"join|агрегац|group\s+by|having|практик\w*\s+4", re.IGNORECASE)
GROUP_NAME = re.compile(r"\b[А-ЯЁ]{2,4}-\d{2}\b")
ROOM = re.compile(r"\b[А-ЯЁA-Z]-\d{3}\b|\bауд", re.IGNORECASE)
CONTEXT = "Сегодня 02.12.2026, среда."
SECTION = Section(
    anchor="db/praktika-4#zadanie",
    course_id="db",
    document_slug="praktika-4",
    document_title="Практика 4",
    section_title="Задание",
    text="Напишите два запроса.",
)
# The prompt, the rules it starts with and the skill that follows them.
CARRIED = [
    ("ANSWER_SYSTEM", "ANSWER_RULES", "explain"),
    ("ANSWER_QUIZ_SYSTEM", "ANSWER_RULES", "quiz"),
    ("GENERAL_SYSTEM", "GENERAL_RULES", "explain"),
    ("GENERAL_QUIZ_SYSTEM", "GENERAL_RULES", "quiz"),
    ("SMALL_TALK_SYSTEM", "SMALL_TALK_RULES", "chat"),
    # A creative ask keeps the chat's manner and adds the craft of the piece.
    ("SMALL_TALK_CREATIVE_SYSTEM", "SMALL_TALK_SYSTEM", "creative"),
    ("LESSON_PLAN_SYSTEM", "LESSON_PLAN_RULES", "lesson-plan"),
    ("SUGGESTED_PLAN_SYSTEM", "SUGGESTED_PLAN_RULES", "lesson-plan"),
    ("SUGGESTIONS_SYSTEM", "SUGGESTIONS_RULES", "assignment"),
    ("ANNOUNCEMENT_SYSTEM", "ANNOUNCEMENT_RULES", "announcement"),
    ("SLIDES_SYSTEM", "SLIDES_RULES", "slide-points"),
    ("DECK_SYSTEM", "DECK_RULES", "deck"),
    ("REVIEW_ADVICE_SYSTEM", "REVIEW_ADVICE_RULES", "review"),
]
# The skills that end with a sample; the chat and the slide points have none.
SAMPLED = [name for name in NAMES if name not in ("chat", "slide-points")]


def _file(name):
    return (SKILLS / f"{name}.md").read_text(encoding="utf-8")


def _example(body):
    """The skill's example: what follows its line «Образец …»; empty if it has none."""
    _, found, example = body.partition("\nОбразец")
    return example if found else ""


def _system(llm, index=0):
    return llm.calls[index][0][0].content


# --- the files ----------------------------------------------------------------------------------


def test_the_ten_skills_are_next_to_their_loader():
    assert sorted(path.stem for path in SKILLS.glob("*.md")) == NAMES


@pytest.mark.parametrize("name", NAMES)
def test_a_skill_is_its_file_without_the_frontmatter(name):
    text, body = _file(name), skill(name)
    front, _, rest = text.removeprefix("---\n").partition("\n---\n")
    assert f"name: {name}" in front.splitlines()
    assert body == rest.strip() and body
    assert not body.startswith("---") and "purpose:" not in body


def test_a_skill_is_read_once():
    assert skill("explain") is skill("explain")


@pytest.mark.parametrize("name", NAMES)
def test_a_skill_fits_the_token_quota(name):
    assert len(skill(name)) <= SKILL_CHARS


@pytest.mark.parametrize("name", NAMES)
def test_a_skill_states_nothing_the_guards_check(name):
    """A reply that copies an example gives the date guard and the citation checks nothing to
    take for the model's own: no date, time, deadline, group, room, score or demo topic."""
    body = skill(name)
    assert stated_dates(body, TODAY) == set()
    assert stated_times(body, TODAY) == set()
    assert named_deadline(body, TODAY) is None
    assert GROUP_NAME.search(body) is None and ROOM.search(body) is None
    assert not any(group in body for group in DEMO["groups"])
    assert not any(lesson["room"] in body for lesson in DEMO["lessons"])
    assert DEMO_TOPICS.search(body) is None
    assert "балл" not in _example(body).lower()


def test_a_creative_piece_starts_with_itself_and_has_no_images():
    """On the stand a joke came after a preamble on how hard jokes are and before a made-up
    image the client shows as raw markup."""
    rule = next(line for line in skill("creative").splitlines() if "вступлени" in line)
    assert rule.startswith("- ") and "сразу" in rule and "без картинок" in rule.lower()
    assert "Без картинок и ссылок на картинки." in skill("chat")


def test_the_skills_with_a_sample():
    assert [name for name in NAMES if _example(skill(name))] == SAMPLED


@pytest.mark.parametrize("name", SAMPLED)
def test_a_sample_says_it_is_not_to_be_copied(name):
    """On the stand GigaChat wrote the creative sample poem word for word before its joke."""
    header = next(line for line in skill(name).splitlines() if line.startswith("Образец"))
    assert header.endswith(" — не повторяй его в ответе:")


def test_sample_lines_are_the_lines_after_the_header_normalized():
    assert sample_lines("creative") == frozenset(
        {
            "есть у строки свой номер — ключ",
            "он не пустой и не двойной",
            "и, как сквозь тучи солнца луч",
            "найдёт её запрос любой",
        }
    )
    explain = sample_lines("explain")
    assert "первичный ключ — столбец, значение которого однозначно определяет строку таблицы" in (
        explain
    )
    assert "create table students (id int primary key, name text)" in explain


def test_sample_lines_leave_out_the_header_the_note_and_short_lines():
    """«```sql» and «```» are shorter than 12 characters; the deck's note on its one slide is
    the skill's rule, not the sample."""
    assert not any(line.startswith("```") for line in sample_lines("explain"))
    deck = sample_lines("deck")
    assert len(deck) == 1 and next(iter(deck)).startswith('{"title": "транзакция: всё или ничего"')
    for name in SAMPLED:
        lines = sample_lines(name)
        assert lines and all(len(line) >= 12 for line in lines)
        assert not any(line.startswith(("образец", "это только")) for line in lines)


def test_a_skill_without_a_sample_has_no_sample_lines():
    assert sample_lines("chat") == frozenset() == sample_lines("slide-points")


def test_sample_lines_are_read_once():
    assert sample_lines("explain") is sample_lines("explain")


@pytest.mark.parametrize("name", NAMES)
def test_the_frontmatter_names_prompts_that_exist(name):
    front = _file(name).removeprefix("---\n").partition("\n---\n")[0]
    prompts = next(line for line in front.splitlines() if line.startswith("prompts:"))
    named = re.findall(r"\b[A-Z_]+_SYSTEM\b", prompts)
    assert named and all(hasattr(compose, prompt) for prompt in named)


def test_the_image_ships_the_skills():
    """Both Dockerfiles copy `app/` whole, and `.dockerignore` keeps nothing of it out."""
    ignored = [
        line.strip()
        for line in (ROOT / ".dockerignore").read_text().splitlines()
        if line.strip() and not line.startswith("#")
    ]
    for name in NAMES:
        path = f"app/agent/skills/{name}.md"
        assert not any(fnmatch.fnmatch(path, pattern) for pattern in ignored)
    for dockerfile in (ROOT / "Dockerfile", ROOT / "deploy" / "Dockerfile.prebuilt"):
        assert "COPY app ./app" in dockerfile.read_text().splitlines()


# --- the prompts --------------------------------------------------------------------------------


@pytest.mark.parametrize(("prompt", "rules", "name"), CARRIED)
def test_a_prompt_carries_its_skill_after_its_rules(prompt, rules, name):
    assert getattr(compose, prompt) == f"{getattr(compose, rules)}\n\n{skill(name)}"


def test_the_edits_and_the_planner_carry_no_skill():
    for system in (
        compose.REVISION_SYSTEM,
        compose.ADDITION_SYSTEM,
        compose.SHORTEN_SYSTEM,
        PLAN_RULES,
    ):
        assert not any(skill(name) in system for name in NAMES)


def test_the_json_contracts_stay_ahead_of_the_skills():
    slides = compose.SLIDES_SYSTEM
    assert slides.index('{"points": ["…", "…", "…"]}') < slides.index(skill("slide-points"))
    for system, rules in (
        (compose.LESSON_PLAN_SYSTEM, compose.LESSON_PLAN_RULES),
        (compose.SUGGESTED_PLAN_SYSTEM, compose.SUGGESTED_PLAN_RULES),
    ):
        fields = [rules.index(f"- {name}:") for name in LessonPlanFields.model_fields]
        assert fields == sorted(fields) and system.startswith(rules)
    deck = compose.DECK_RULES
    keys = [deck.index(f"- {key}:") for key in ("title", "goals", "practice", "slides")]
    assert keys == sorted(keys) and "Закрой объект сразу после поля slides" in deck
    assert compose.DECK_SYSTEM.startswith(deck)


def test_the_examples_follow_the_json_contracts():
    """The deck's example is one slide of the deck; the plan's, one of the plan's fields."""
    slide = json.loads(_example(skill("deck")).splitlines()[1])
    assert set(slide) == {"title", "points", "example"}
    field = re.match(r'"(\w+)": "', _example(skill("lesson-plan")).splitlines()[1])
    assert field is not None and field[1] in LessonPlanFields.model_fields


def test_the_response_formats_are_unchanged():
    fields = list(LessonPlanFields.model_fields)
    assert compose.LESSON_PLAN_RESPONSE_FORMAT == {
        "type": "json_schema",
        "json_schema": {
            "name": "lesson_plan",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {name: {"type": "string"} for name in fields},
                "required": fields,
                "additionalProperties": False,
            },
        },
    }
    assert compose.REVISION_RESPONSE_FORMAT["json_schema"]["schema"] == {
        "type": "object",
        "properties": {"line": {"type": "integer"}, "text": {"type": "string"}},
        "required": ["line", "text"],
        "additionalProperties": False,
    }
    assert compose.SLIDES_RESPONSE_FORMAT["json_schema"]["schema"] == {
        "type": "object",
        "properties": {"points": {"type": "array", "items": {"type": "string"}}},
        "required": ["points"],
        "additionalProperties": False,
    }


# --- the branch picks the skill -----------------------------------------------------------------


def scripted(*replies):
    return ScriptedLLM([LLMResponse(content=reply) for reply in replies])


def test_an_answer_to_a_creative_ask_takes_the_quiz():
    explained, quiz = scripted("Текст [1]."), scripted("1. Вопрос? [1]")
    compose.answer(explained, question="Что сдавать?", sections=[SECTION])
    compose.answer(quiz, question="Придумай вопросы", sections=[SECTION], quiz=True)
    assert _system(explained) == compose.ANSWER_SYSTEM
    assert _system(quiz) == compose.ANSWER_QUIZ_SYSTEM


def test_a_general_answer_to_a_creative_ask_takes_the_quiz():
    history = [ChatMessage(role="user", content="Придумай задачи про индексы")]
    llm = scripted("1. Задача.")
    compose.general_answer(llm, history=history, context=CONTEXT, quiz=True)
    assert _system(llm) == f"{compose.GENERAL_QUIZ_SYSTEM}\n\n{CONTEXT}"


def test_a_creative_chat_ask_takes_the_craft_of_the_piece():
    history = [ChatMessage(role="user", content="Напиши стих")]
    llm = scripted("Стих.")
    compose.small_talk(llm, history=history, context=CONTEXT, creative=True)
    assert _system(llm) == f"{compose.SMALL_TALK_CREATIVE_SYSTEM}\n\n{CONTEXT}"


def test_a_turn_asking_for_questions_answers_with_the_quiz(deps):
    agent, llm = make_agent([plan(search="JOIN"), said("1. Что вернёт LEFT JOIN? [5]")])
    cid = deps.conversations.create("teacher-demo")
    ask(agent, deps, cid, "Придумай 5 вопросов для контрольной по JOIN")
    assert len(llm.calls) == 2 and _system(llm, 1) == compose.ANSWER_QUIZ_SYSTEM


def test_a_turn_asking_a_question_answers_with_the_explanation(deps):
    agent, llm = make_agent(
        [plan(search="LEFT JOIN", course="Базы данных"), said("LEFT JOIN оставляет строки [1].")]
    )
    ask(agent, deps, deps.conversations.create("teacher-demo"), "Что такое LEFT JOIN?")
    assert len(llm.calls) == 2 and _system(llm, 1) == compose.ANSWER_SYSTEM


def test_a_creative_ask_the_materials_lack_gets_the_quiz_from_general_knowledge(deps):
    agent, llm = make_agent([plan(search="индексы"), said("1. Зачем нужен индекс?")])
    ask(agent, deps, deps.conversations.create("teacher-demo"), "Придумай 3 задачи про индексы")
    assert len(llm.calls) == 2
    assert _system(llm, 1).startswith(f"{compose.GENERAL_QUIZ_SYSTEM}\n\n")


def test_a_poem_in_the_chat_gets_the_creative_skill(deps):
    agent, llm = make_agent([plan(search="SQL"), said("[ОБЩИЕ ЗНАНИЯ]\nСтрока, строка.")])
    ask(agent, deps, deps.conversations.create("teacher-demo"), "Напиши стих про SQL")
    assert len(llm.calls) == 2
    assert _system(llm, 1).startswith(f"{compose.SMALL_TALK_CREATIVE_SYSTEM}\n\n")


def test_a_greeting_in_the_chat_gets_the_chat_skill_alone(deps):
    agent, llm = make_agent([plan(), said("Привет!")])
    ask(agent, deps, deps.conversations.create("teacher-demo"), "дарова")
    system = _system(llm, 1)
    assert system.startswith(f"{compose.SMALL_TALK_SYSTEM}\n\n") and skill("creative") not in system


# --- the offline stand-in -----------------------------------------------------------------------


def test_offline_answers_the_quiz_as_the_explanation():
    question, sections = "Придумай вопросы", [SECTION]
    quiz = compose.answer(OfflineLLM(), question=question, sections=sections, quiz=True)
    assert quiz and quiz == compose.answer(OfflineLLM(), question=question, sections=sections)


def test_offline_answers_a_creative_chat_ask_with_its_list():
    history = [ChatMessage(role="user", content="Напиши стих")]
    reply = compose.small_talk(OfflineLLM(), history=history, context=CONTEXT, creative=True)
    assert reply == SMALL_TALK


def test_offline_general_quiz_needs_the_model():
    history = [ChatMessage(role="user", content="Придумай задачи про индексы")]
    with pytest.raises(LLMError) as raised:
        compose.general_answer(OfflineLLM(), history=history, context=CONTEXT, quiz=True)
    assert raised.value.code == "needs_model"
