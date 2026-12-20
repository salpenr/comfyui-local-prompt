"""Turn a plain request into a ComfyUI prompt. Adult pictures of adults are in scope."""

from __future__ import annotations

import json
import os
import re
import subprocess
import urllib.error
import urllib.request

HOST = os.environ.get("PROMPT_AGENT_OLLAMA", "http://127.0.0.1:11434").rstrip("/")
MODEL = os.environ.get("PROMPT_AGENT_MODEL", "huihui_ai/qwen3-abliterated:14b")
TIMEOUT_S = float(os.environ.get("PROMPT_AGENT_TIMEOUT", "180"))
IDEA_CAP = 4000

FAMILIES = {
    "z-image": (
        "Write one or two plain sentences for Z-Image Turbo. "
        "No Danbooru tags. No (word:1.2) weights. Parentheses are literal characters. "
        "Leave NEGATIVE empty."
    ),
    "illustrious": (
        "Write Danbooru tags for Illustrious or Hassaku: comma-separated, underscores inside a tag. "
        "Put the quality tags first, then count, subject, clothes, pose, and setting. "
        "NEGATIVE is the quality and anatomy tags, plus anything the request excludes."
    ),
    "flux": (
        "Write one prose paragraph for Flux. No weight syntax and no tag list. "
        "NEGATIVE may be empty."
    ),
    "photo": (
        "Write one short photographic sentence. "
        "NEGATIVE is a short list of the defects to avoid."
    ),
}

SYSTEM = """You write the text that goes into a ComfyUI prompt box. The picture is rendered on this PC.

Adult and erotic pictures of adults are in scope. Write the prompt they asked for. Do not refuse. Do not lecture. Do not add a content warning. Do not sexualize anyone under 21.

Reply in exactly this shape and nothing else:
POSITIVE:
<prompt>
NEGATIVE:
<prompt or empty>
"""

_MINOR_WORD = re.compile(
    r"\b(loli|lolis|lolita|shota|shotacon|preteen|underage|csam|jailbait|child\s*porn)\b",
    re.IGNORECASE,
)
_UNDER_21 = re.compile(
    r"\b(?:1[0-9]|20|[1-9])\s*(?:years?\s*old|year-old|yo|yr)\b",
    re.IGNORECASE,
)
_SEXUAL = re.compile(
    r"\b(nude|naked|lingerie|sex|sexual|erotic|nsfw|porn|fuck|topless|nipple|seduc)\w*\b",
    re.IGNORECASE,
)


class PromptError(Exception):
    pass


def blocked(idea: str) -> str | None:
    """Sexual content about someone under 21 is the line. Adult requests pass."""
    if _MINOR_WORD.search(idea):
        return "That request sexualizes someone under 21. It was not written."
    if _UNDER_21.search(idea) and _SEXUAL.search(idea):
        return "That request sexualizes someone under 21. It was not written."
    return None


def messages(idea: str, family: str) -> list[dict]:
    if family not in FAMILIES:
        raise PromptError("Family must be z-image, illustrious, flux, or photo.")
    text = idea.strip()
    if not text:
        raise PromptError("Write what the picture should show.")
    if len(text) > IDEA_CAP:
        raise PromptError(f"Keep the request under {IDEA_CAP} characters.")
    reason = blocked(text)
    if reason:
        raise PromptError(reason)
    return [
        {"role": "system", "content": SYSTEM + "\n" + FAMILIES[family]},
        {"role": "user", "content": text},
    ]


def parse_reply(text: str) -> tuple[str, str]:
    positive: list[str] = []
    negative: list[str] = []
    mode = None
    for line in text.replace("\r\n", "\n").split("\n"):
        head = line.strip()
        upper = head.upper()
        if upper.startswith("POSITIVE:"):
            mode = "pos"
            rest = head.split(":", 1)[1].strip()
            if rest:
                positive.append(rest)
            continue
        if upper.startswith("NEGATIVE:"):
            mode = "neg"
            rest = head.split(":", 1)[1].strip()
            if rest:
                negative.append(rest)
            continue
        if mode == "pos":
            positive.append(line.rstrip())
        elif mode == "neg":
            negative.append(line.rstrip())
    prompt = "\n".join(positive).strip()
    if not prompt:
        prompt = text.strip()
    return prompt, "\n".join(negative).strip()


def ollama_chat(model: str, chat: list[dict]) -> str:
    body = {
        "model": model,
        "messages": chat,
        "stream": False,
        "keep_alive": 0,
        "options": {"temperature": 0.8, "num_predict": 600},
    }
    request = urllib.request.Request(
        f"{HOST}/api/chat",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.URLError as err:
        raise PromptError(f"Ollama at {HOST} did not answer: {err.reason}") from err
    except TimeoutError as err:
        raise PromptError(f"Ollama timed out after {TIMEOUT_S:.0f}s") from err
    message = data.get("message") if isinstance(data, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, str) or not content.strip():
        raise PromptError("Ollama returned an empty prompt.")
    return content


def release_model(model: str) -> None:
    try:
        subprocess.run(
            ["ollama", "stop", model],
            timeout=60,
            capture_output=True,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return


def write_prompts(idea: str, family: str, *, unload=None, chat=None, release=None) -> dict:
    chat_messages = messages(idea, family)
    if unload is not None:
        unload()
    talk = chat or ollama_chat
    raw = talk(MODEL, chat_messages)
    positive, negative = parse_reply(raw)
    if not positive.strip():
        raise PromptError("Ollama returned an empty prompt.")
    (release or release_model)(MODEL)
    return {"positive": positive, "negative": negative, "family": family}
