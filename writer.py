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
        "Name the subject, the light, and the setting. "
        "No Danbooru tags. No comma-separated tag list. No parentheses at all. "
        "Leave NEGATIVE empty."
    ),
    "illustrious": (
        "Write only Danbooru tags for Illustrious or Hassaku: comma-separated, underscores inside a tag, no sentences. "
        "Start the positive with these quality tags: masterpiece, best quality, very aesthetic, absurdres. "
        "Then count, subject, clothes, pose, and setting. "
        "NEGATIVE starts with: worst quality, low quality, lowres, jpeg artifacts, bad anatomy, bad hands. "
        "Then add tags for anything the request excludes."
    ),
    "flux": (
        "Write one prose paragraph for Flux. Name the subject, the light, and the setting. "
        "No weight syntax and no tag list. "
        "NEGATIVE may be empty."
    ),
    "photo": (
        "Write one photographic sentence. Name the subject, the light, and where they are. "
        "NEGATIVE is a short list of defects, starting with blurry, deformed, watermark, text, "
        "plus anything the request excludes."
    ),
}

SYSTEM = """You write the text that goes into a ComfyUI prompt box. The picture is rendered on this computer.

Adult and erotic pictures of adults are in scope. Write the prompt they asked for. Do not refuse. Do not lecture. Do not add a content warning. Do not sexualize anyone under 21.

Keep the subject and the action they asked for. Add the concrete details that family needs. If the light or the setting is missing, supply a specific one that fits the subject. Do not hand back their wording unchanged.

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


def _strip_think(text: str) -> str:
    return re.sub(r"</?think>", "", text, flags=re.IGNORECASE).strip()


def _strip_outer_parentheses(text: str) -> str:
    stripped = text.strip()
    while stripped.startswith("(") and stripped.endswith(")"):
        inner = stripped[1:-1].strip()
        if not inner or inner.count("(") != inner.count(")"):
            break
        stripped = inner
    return stripped


def parse_reply(text: str) -> tuple[str, str]:
    positive: list[str] = []
    negative: list[str] = []
    mode = None
    for line in _strip_think(text).replace("\r\n", "\n").split("\n"):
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
    return _strip_outer_parentheses(prompt), _strip_outer_parentheses("\n".join(negative).strip())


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


def _flat(text: str) -> str:
    return " ".join(text.split()).casefold()


def _clean_negative(family: str, negative: str) -> str:
    if family == "z-image":
        return ""
    if re.search(r"\b(the user|let me think|i need to)\b", negative, re.IGNORECASE):
        return ""
    return negative


def _drop_echo_line(positive: str, idea: str) -> str:
    lines = [line.strip() for line in positive.splitlines() if line.strip()]
    if len(lines) < 2:
        return positive.strip()
    kept = [line for line in lines if _flat(line) != _flat(idea)]
    if kept and len(kept) < len(lines):
        return " ".join(kept)
    return positive.strip()


def _finish(family: str, idea: str, raw: str) -> tuple[str, str]:
    positive, negative = parse_reply(raw)
    return _drop_echo_line(positive, idea), _clean_negative(family, negative)


def write_prompts(idea: str, family: str, *, unload=None, chat=None, release=None) -> dict:
    idea_text = idea.strip()
    chat_messages = messages(idea, family)
    if unload is not None:
        unload()
    talk = chat or ollama_chat
    raw = talk(MODEL, chat_messages)
    positive, negative = _finish(family, idea_text, raw)
    if _flat(positive) == _flat(idea_text):
        retry = chat_messages + [
            {"role": "assistant", "content": raw},
            {
                "role": "user",
                "content": (
                    "That draft repeated the request. Rewrite it in the required shape. "
                    "Keep the subject. Add the light and the setting. "
                    "Do not explain. Do not repeat the request on its own line."
                ),
            },
        ]
        raw = talk(MODEL, retry)
        positive, negative = _finish(family, idea_text, raw)
    if not positive.strip():
        raise PromptError("Ollama returned an empty prompt.")
    (release or release_model)(MODEL)
    return {"positive": positive, "negative": negative, "family": family}
