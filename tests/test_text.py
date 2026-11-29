import pytest

from app.sources.text import slugify, stem_tokens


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
