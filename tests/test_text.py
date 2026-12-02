import pytest

from app.sources.text import expand_query_stems, slugify, stem_tokens


@pytest.mark.parametrize(
    "text,slug",
    [
        ("Критерии и шкала", "kriterii-i-shkala"),
        ("Тема 4. SQL JOIN", "tema-4-sql-join"),
        ("Формат сдачи", "format-sdachi"),
        ("  Цели!  ", "celi"),
        ("Учебная база", "uchebnaya-baza"),
    ],
)
def test_slugify(text, slug):
    assert slugify(text) == slug


def test_stem_tokens_drops_stop_words_and_keeps_latin():
    tokens = stem_tokens("Что сдавать по JOIN?")
    assert "join" in tokens and "что" not in tokens and "по" not in tokens and len(tokens) == 2


def test_stemming_matches_word_forms():
    assert stem_tokens("критерии") == stem_tokens("критериям")


def test_forms_of_sdat_share_one_stem_and_sdvig_stays_apart():
    forms = "сдать сдавать сдача сдачи сдаю сдадут сдаст сдайте сдаётся".split()
    assert {stem for form in forms for stem in stem_tokens(form)} == {"сда"}
    assert stem_tokens("сдвиг") == ["сдвиг"]


@pytest.mark.parametrize(
    "word",
    "оценка оценки оценивание оценивается оценить оценивать критерий баллов шкалу".split(),
)
def test_a_grading_word_brings_the_scale_words(word):
    expanded = expand_query_stems(stem_tokens(word))
    assert set(stem_tokens("критерии шкала баллы")) <= set(expanded)
    assert len(expanded) == len(set(expanded))


def test_the_querys_own_stems_come_first_and_the_ocen_forms_are_not_added():
    own = stem_tokens("оценка практики 4")
    assert expand_query_stems(own) == [*own, *stem_tokens("критерии баллы шкала")]
    assert expand_query_stems(stem_tokens("критерии")) == stem_tokens("критерии баллы шкала")


def test_a_query_without_grading_words_is_not_expanded():
    own = stem_tokens("Какой дедлайн практики и срок сдачи")
    assert expand_query_stems(own) == own
