# Local Prompt

A Prompt button for ComfyUI. You describe the picture. A model already running in Ollama writes the prompt in the form that checkpoint expects. Then that model leaves the GPU so the sampler can use the card.

One NVIDIA card in the 12–16 GB range cannot keep a 14B language model and Z-Image or Flux loaded together. This button runs them one at a time.

## Install

Ollama needs to be running at `http://127.0.0.1:11434`.

```
cd ComfyUI/custom_nodes
git clone https://github.com/salpenr/comfyui-local-prompt.git
```

Restart ComfyUI. The Prompt button is at the top right.

The default model is `huihui_ai/qwen3-abliterated:14b`. Pull that tag, or point the button at a tag you already have. Set this before ComfyUI starts:

```
set PROMPT_AGENT_MODEL=your-tag
```

On Linux or macOS, use `export` instead of `set`.

## Families

| Family | What it writes |
| --- | --- |
| z-image | One or two plain sentences naming the subject, the light, and the setting. No tag list and no `(word:1.2)` weights. The negative prompt is empty. |
| illustrious | Danbooru tags for Illustrious or Hassaku. The positive starts with `masterpiece, best quality, very aesthetic, absurdres`. |
| flux | One prose paragraph naming the subject, the light, and the setting. The negative prompt may be empty. |
| photo | One photographic sentence naming the subject, the light, and the place, plus a short negative. |

The button reads the UNET or checkpoint file on the sampler and picks the family from that name. Change the dropdown when you want a different family. That choice stays until the file on the graph changes.

The button writes into the CLIP Text Encode node wired to the sampler, including a Flux encode's `clip_l` and `t5xxl` fields. A negative prompt is written only when a separate encode node is wired to the negative input. A Conditioning Zero Out keeps the negative text in the panel, because that graph has no negative prompt.

If the draft repeats the request word for word, the button asks once more for the light and the setting. The Local Prompt node does the same writing inside a graph. Put that node ahead of the text encode.

## One GPU

Write unloads ComfyUI's models, asks Ollama, and then stops that Ollama model. If a picture is already sampling, the request is refused so the sampler is not unloaded mid-job.

## What it will write

Adult and erotic pictures of adults are in scope. A sexual request about someone under 21 is refused before the model is called.

## Settings

| Variable | Default |
| --- | --- |
| `PROMPT_AGENT_OLLAMA` | `http://127.0.0.1:11434` |
| `PROMPT_AGENT_MODEL` | `huihui_ai/qwen3-abliterated:14b` |
| `PROMPT_AGENT_TIMEOUT` | `180` |

## Tests

From this folder, with no Ollama call:

```
python -m unittest test_writer.py
```

## License

GPL-3.0, the same terms as ComfyUI, because this node calls ComfyUI's server.
