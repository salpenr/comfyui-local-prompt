import { app } from "../../scripts/app.js";

const FAMILIES = [
  ["z-image", "Z-Image"],
  ["illustrious", "Illustrious / Hassaku"],
  ["flux", "Flux"],
  ["photo", "Photo"],
];

function graphNodes() {
  const graph = app.graph;
  if (!graph) return [];
  if (Array.isArray(graph._nodes)) return graph._nodes;
  if (Array.isArray(graph.nodes)) return graph.nodes;
  return [];
}

function selectedNodes() {
  const canvas = app.canvas;
  if (!canvas) return [];
  if (canvas.selected_nodes) return Object.values(canvas.selected_nodes);
  if (canvas.selectedItems) return [...canvas.selectedItems];
  return [];
}

function isClip(node) {
  const kind = node?.type || node?.comfyClass || "";
  return kind === "CLIPTextEncode";
}

function isSampler(node) {
  const kind = node?.type || node?.comfyClass || "";
  return kind === "KSampler" || kind === "KSamplerAdvanced";
}

function nodeByLink(linkId) {
  const graph = app.graph;
  if (!graph || linkId == null) return null;
  const links = graph.links;
  const link = links?.[linkId] ?? (typeof links?.get === "function" ? links.get(linkId) : null);
  if (!link) return null;
  const origin = link.origin_id ?? link.originId;
  if (typeof graph.getNodeById === "function") return graph.getNodeById(origin);
  return graphNodes().find((node) => node.id === origin) || null;
}

function setText(node, value) {
  const widget = (node.widgets || []).find((item) => item.name === "text");
  if (!widget) return false;
  widget.value = value;
  if (typeof widget.callback === "function") widget.callback(value);
  return true;
}

function applyToGraph(positive, negative) {
  const samplers = graphNodes().filter(isSampler);
  let positiveNode = null;
  let negativeNode = null;
  for (const sampler of samplers) {
    for (const input of sampler.inputs || []) {
      if (input.name === "positive") positiveNode = nodeByLink(input.link);
      if (input.name === "negative") negativeNode = nodeByLink(input.link);
    }
    if (positiveNode || negativeNode) break;
  }
  const clips = graphNodes().filter(isClip);
  const chosen = selectedNodes().filter(isClip);
  if (!isClip(positiveNode)) {
    positiveNode = chosen[0] || clips.find((node) => !/negative/i.test(node.title || "")) || clips[0] || null;
  }
  if (!isClip(negativeNode)) {
    negativeNode = chosen[1] || clips.find((node) => /negative/i.test(node.title || "")) || null;
  }
  const wrote = [];
  if (positiveNode && setText(positiveNode, positive)) wrote.push("positive");
  if (negative && negativeNode && negativeNode !== positiveNode && setText(negativeNode, negative)) {
    wrote.push("negative");
  }
  return wrote;
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children || []) node.append(child);
  return node;
}

app.registerExtension({
  name: "local.prompt.agent",
  async setup() {
    const style = document.createElement("style");
    style.textContent = `
      #local-prompt-toggle, #local-prompt-panel { font: 13px/1.35 sans-serif; color: #eee; }
      #local-prompt-toggle {
        position: fixed; top: 8px; right: 12px; z-index: 1000;
        background: #1b1b1b; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 6px 10px;
      }
      #local-prompt-panel {
        position: fixed; top: 42px; right: 12px; z-index: 1000; width: 340px;
        background: #141414; border: 1px solid #444; border-radius: 8px; padding: 10px;
        display: none; box-shadow: 0 8px 24px rgba(0,0,0,.4);
      }
      #local-prompt-panel textarea, #local-prompt-panel select {
        width: 100%; box-sizing: border-box; margin-top: 6px; background: #0e0e0e; color: #eee;
        border: 1px solid #333; border-radius: 4px; padding: 6px;
      }
      #local-prompt-panel .row { display: flex; gap: 6px; margin-top: 8px; }
      #local-prompt-panel button {
        background: #2a2a2a; color: #eee; border: 1px solid #555; border-radius: 4px; padding: 6px 10px;
      }
      #local-prompt-status { min-height: 1.2em; margin-top: 8px; color: #bbb; }
    `;
    document.body.append(style);

    const idea = el("textarea", { rows: "5", placeholder: "What should the picture show?" });
    const family = el("select");
    for (const [value, label] of FAMILIES) {
      family.append(el("option", { value, text: label }));
    }
    const positive = el("textarea", { rows: "4", placeholder: "Positive prompt" });
    const negative = el("textarea", { rows: "3", placeholder: "Negative prompt" });
    const status = el("div", { id: "local-prompt-status" });
    const write = el("button", { type: "button", text: "Write" });
    const use = el("button", { type: "button", text: "Use on graph" });
    const panel = el("div", { id: "local-prompt-panel" }, [
      el("div", { text: "Local prompt" }),
      family,
      idea,
      el("div", { class: "row" }, [write, use]),
      positive,
      negative,
      status,
    ]);
    const toggle = el("button", { id: "local-prompt-toggle", type: "button", text: "Prompt" });
    toggle.addEventListener("click", () => {
      panel.style.display = panel.style.display === "block" ? "none" : "block";
    });
    write.addEventListener("click", async () => {
      write.disabled = true;
      status.textContent = "Writing. The picture model leaves the GPU until this finishes.";
      try {
        const response = await fetch("/api/local_prompt_agent/write", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idea: idea.value, family: family.value }),
        });
        const payload = await response.json();
        if (!response.ok || payload.error) {
          status.textContent = payload.error || "The prompt was not written.";
          return;
        }
        positive.value = payload.positive || "";
        negative.value = payload.negative || "";
        const wrote = applyToGraph(positive.value, negative.value);
        status.textContent = wrote.length
          ? "Wrote " + wrote.join(" and ") + " on the graph. The GPU is free."
          : "Prompt is ready. Select a CLIP Text Encode node, then Use on graph.";
      } catch (err) {
        status.textContent = err instanceof Error ? err.message : "The prompt was not written.";
      } finally {
        write.disabled = false;
      }
    });
    use.addEventListener("click", () => {
      const wrote = applyToGraph(positive.value, negative.value);
      status.textContent = wrote.length
        ? "Wrote " + wrote.join(" and ") + " on the graph."
        : "No CLIP Text Encode node on this graph.";
    });
    document.body.append(toggle, panel);
  },
});
