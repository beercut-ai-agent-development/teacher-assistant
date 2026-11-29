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
