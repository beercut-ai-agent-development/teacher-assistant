"""Skills: how a good result of a request looks, as craft rules and one short example.

Each `<name>.md` here opens with a frontmatter (`name`, the prompts it joins, its purpose); the
text after it follows the request's own rules in the system prompt. The examples use topics the
demo materials do not have, so the model cannot pass one off as course material. The image
copies `app/` whole, these files with it.
"""

from functools import cache
from importlib.resources import files

# Every skill by name: the files next to this loader.
NAMES = tuple(
    sorted(
        entry.name.removesuffix(".md")
        for entry in files(__name__).iterdir()
        if entry.name.endswith(".md")
    )
)
_SAMPLE_HEADER = "Образец"
_SAMPLE_NOTE = "Это только"  # the deck's rule after its one slide, not part of the sample
# A shorter line («```sql», «Ответы:») is a common phrase, not the sample's own.
_SAMPLE_CHARS = 12


@cache
def skill(name: str) -> str:
    """The text of skill `name` the model sees: its file without the frontmatter."""
    text = files(__name__).joinpath(f"{name}.md").read_text(encoding="utf-8")
    _, _, body = text.split("---\n", 2)
    return body.strip()


def normalized(line: str) -> str:
    """A line as it is compared with a sample: spaces collapsed, case folded, no stops at its
    end."""
    return " ".join(line.split()).casefold().rstrip(".,;:!?… ")


@cache
def sample_lines(name: str) -> frozenset[str]:
    """The lines of skill `name`'s sample, normalized: those after its line «Образец …» but a
    note «Это только …», of `_SAMPLE_CHARS` or more; empty if the skill has no sample."""
    lines = skill(name).splitlines()
    header = next((i for i, line in enumerate(lines) if line.startswith(_SAMPLE_HEADER)), None)
    if header is None:
        return frozenset()
    sample = (normalized(line) for line in lines[header + 1 :] if not line.startswith(_SAMPLE_NOTE))
    return frozenset(line for line in sample if len(line) >= _SAMPLE_CHARS)
