"""Skills: how a good result of a request looks, as craft rules and one short example.

Each `<name>.md` here opens with a frontmatter (`name`, the prompts it joins, its purpose); the
text after it follows the request's own rules in the system prompt. The examples use topics the
demo materials do not have, so the model cannot pass one off as course material. The image
copies `app/` whole, these files with it.
"""

from functools import cache
from importlib.resources import files


@cache
def skill(name: str) -> str:
    """The text of skill `name` the model sees: its file without the frontmatter."""
    text = files(__name__).joinpath(f"{name}.md").read_text(encoding="utf-8")
    _, _, body = text.split("---\n", 2)
    return body.strip()
