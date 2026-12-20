"""Prompt button for ComfyUI. A local Ollama model writes the prompt, then the GPU is freed."""

from __future__ import annotations

import asyncio

import server
from aiohttp import web

from .writer import MODEL, PromptError, write_prompts

WEB_DIRECTORY = "./web"


def _busy() -> bool:
    queue = server.PromptServer.instance.prompt_queue
    return queue.get_tasks_remaining() > 0


def _unload() -> None:
    import comfy.model_management as management

    management.unload_all_models()
    management.soft_empty_cache()


def _run(idea: str, family: str) -> dict:
    if _busy():
        raise PromptError("A picture is sampling. Wait until it finishes, then write the prompt.")
    return write_prompts(idea, family, unload=_unload)


class LocalPrompt:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "idea": ("STRING", {"multiline": True, "default": ""}),
                "family": (["z-image", "illustrious", "flux", "photo"],),
            }
        }

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("positive", "negative")
    FUNCTION = "write"
    CATEGORY = "prompt"
    DESCRIPTION = (
        f"Writes a prompt with {MODEL}, then unloads that model so the sampler can use the GPU. "
        "Put this node ahead of the text encode. The Prompt button does the same thing without a node."
    )

    def write(self, idea, family):
        try:
            result = _run(idea, family)
        except PromptError as err:
            raise RuntimeError(str(err)) from err
        return (result["positive"], result["negative"])


@server.PromptServer.instance.routes.post("/local_prompt_agent/write")
async def write_route(request):
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Send JSON with idea and family."}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"error": "Send JSON with idea and family."}, status=400)
    idea = body.get("idea")
    family = body.get("family")
    if not isinstance(idea, str) or not isinstance(family, str):
        return web.json_response({"error": "idea and family must be text."}, status=400)
    try:
        result = await asyncio.to_thread(_run, idea, family)
    except PromptError as err:
        return web.json_response({"error": str(err)}, status=400)
    except Exception as err:
        return web.json_response({"error": f"{type(err).__name__}: {err}"}, status=500)
    return web.json_response(result)


NODE_CLASS_MAPPINGS = {"LocalPrompt": LocalPrompt}
NODE_DISPLAY_NAME_MAPPINGS = {"LocalPrompt": "Local Prompt"}
