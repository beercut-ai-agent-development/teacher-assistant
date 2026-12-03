"""Text helpers: slugs for anchors and Russian stems for full-text search."""

import re

import snowballstemmer

_TRANSLIT = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "g",
    "д": "d",
    "е": "e",
    "ё": "e",
    "ж": "zh",
    "з": "z",
    "и": "i",
    "й": "y",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "h",
    "ц": "c",
    "ч": "ch",
    "ш": "sh",
    "щ": "sch",
    "ъ": "",
    "ы": "y",
    "ь": "",
    "э": "e",
    "ю": "yu",
    "я": "ya",
}

STOP_WORDS = frozenset(
    "и в во на по у к с со о об от до за из для что как это а но или ли же бы не"
    " мне меня мой моя мои какие какой какая".split()
)

_NON_SLUG_RE = re.compile(r"[^0-9a-z]+")
_TOKEN_RE = re.compile(r"[0-9a-zа-я]+")
_CYRILLIC_RE = re.compile(r"[а-я]")
# Snowball keeps «сдавать» (сдава), «сдать» (сдат) and «сдачи» (сдач) apart; one stem joins them.
# «сдвиг» and «сдабривать» do not match.
_SDAT_RE = re.compile(r"сда(?:[вдейлмнстчшю].*)?")

# Changes whenever `stem_tokens` stems differently: an index of another version is rebuilt.
STEM_VERSION = "2"

_stemmer = snowballstemmer.stemmer("russian")


def slugify(text: str) -> str:
    transliterated = "".join(_TRANSLIT.get(ch, ch) for ch in text.lower())
    return _NON_SLUG_RE.sub("-", transliterated).strip("-")


def stem_tokens(text: str) -> list[str]:
    tokens = _TOKEN_RE.findall(text.lower().replace("ё", "е"))
    stems = [
        _stemmer.stemWord(token) if _CYRILLIC_RE.search(token) else token
        for token in tokens
        if token not in STOP_WORDS
    ]
    return ["сда" if _SDAT_RE.fullmatch(stem) else stem for stem in stems]


# A teacher asks how a practice «оценивается»; the section that answers is written in «критерии»,
# «шкала», «баллы». A query with a stem of either list gets the stems of the scale words added.
# The «оцен…» stems are not added: a section on grading in general («Оценивание») would then
# outrank the practice's own scale. The index keeps each word's own stem: `STEM_VERSION` stays.
_GRADING_QUESTION_WORDS = "оценка оценки оценок оценивание оценивается оценить оценивать"
_GRADING_SCALE_WORDS = "критерий критерии балл баллы баллов шкала"
_GRADING_STEMS = frozenset(stem_tokens(f"{_GRADING_QUESTION_WORDS} {_GRADING_SCALE_WORDS}"))
_SCALE_STEMS = tuple(dict.fromkeys(stem_tokens(_GRADING_SCALE_WORDS)))


# Words of a question's form, not of its topic: «что такое», «объясни подробнее», «расскажи про».
# A query drops their stems: «такое» stems to «так», as does «так, чтобы» in a section, and that
# rare stem outranked «left join». The index keeps every word, so `STEM_VERSION` stays.
_QUERY_FILLER_WORDS = (
    "такое такой такая такие так между про объясни объясните поясни поясните расскажи"
    " расскажите подробнее подробно пожалуйста"
)
QUERY_FILLER_STEMS = frozenset(stem_tokens(_QUERY_FILLER_WORDS))


def expand_query_stems(stems: list[str]) -> list[str]:
    """The query's stems as given, then the scale stems it lacks if it has a grading stem."""
    if _GRADING_STEMS.isdisjoint(stems):
        return stems
    return [*stems, *(stem for stem in _SCALE_STEMS if stem not in stems)]


# Teachers write SQL keywords in Cyrillic slang («джоины», «селект») and the adjective
# «агрегатные» for «агрегация»; the materials use the term. A query stem here also searches
# for its terms. Kept apart from the filler and grading words so each list stays one idea.
QUERY_SYNONYMS: dict[str, tuple[str, ...]] = {
    "джоин": ("join",),
    "джойн": ("join",),
    "селект": ("select",),
    "агрегатн": ("агрегац",),
}


def with_synonyms(stems: list[str]) -> list[str]:
    """The stems as given, then the terms of their slang and transliteration they lack."""
    extra = [term for stem in stems for term in QUERY_SYNONYMS.get(stem, ())]
    return [*stems, *(term for term in dict.fromkeys(extra) if term not in stems)]
