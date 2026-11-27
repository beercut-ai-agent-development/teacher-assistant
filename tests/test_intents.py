import pytest

from app.agent.intents import detect_confirmation, has_publish_intent


@pytest.mark.parametrize(
    "text", ["Подтверждаю", "да, публикуй!", " ДА ", "Подтверждаю публикацию."]
)
def test_confirm_phrases(text):
    assert detect_confirmation(text) == "confirm"


@pytest.mark.parametrize("text", ["Отмена", "не публикуй", "Нет."])
def test_cancel_phrases(text):
    assert detect_confirmation(text) == "cancel"


@pytest.mark.parametrize(
    "text",
    [
        "да, но поменяй срок",
        "Опубликуй это задание для ИС-21",
        "подтверждаю, что студенты опоздали",
        "",
    ],
)
def test_longer_messages_are_not_confirmations(text):
    assert detect_confirmation(text) is None


def test_publish_intent():
    assert has_publish_intent("Опубликуй это задание для ИС-21")
    assert has_publish_intent("Размести объявление")
    assert not has_publish_intent("Подготовь практику по JOIN для ИС-21")


@pytest.mark.parametrize(
    "text",
    [
        "не публикуй",
        "Пока не публикуй",
        "не надо публиковать",
        "не размещай объявление",
        "Пока не публикуй, просто сохрани черновик",
    ],
)
def test_negated_requests_are_not_publish_intent(text):
    assert not has_publish_intent(text)


def test_publish_intent_with_negation_elsewhere():
    assert has_publish_intent("Опубликуй, не откладывая")
