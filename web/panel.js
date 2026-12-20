import { app } from "../../scripts/app.js";
import { applyPrompts, detectFamily } from "./apply.js";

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

function graphLinks() {
  return app.graph?.links;
}

function familyLabel(value) {
  return FAMILIES.find(([id]) => id === value)?.[1] || value;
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

function describeApply(result) {
  if (!result.wrote.length && !result.note) return "No CLIP Text Encode node on this graph.";
  const wrote = result.wrote.length ? "Wrote " + result.wrote.join(" and ") + " on the graph." : "Prompt is ready.";
  return result.note ? wrote + " " + result.note : wrote;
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
    let seenLoader = "";
    let lockedFamily = "";
    let settingFamily = false;

    function syncFamily() {
      const found = detectFamily(graphNodes(), graphLinks());
      if (found.name !== seenLoader) {
        seenLoader = found.name;
        lockedFamily = "";
      }
      if (found.family && !lockedFamily) {
        settingFamily = true;
        family.value = found.family;
        settingFamily = false;
      }
      return found;
    }

    family.addEventListener("change", () => {
      if (!settingFamily) lockedFamily = family.value;
    });
    toggle.addEventListener("click", () => {
      const open = panel.style.display === "block";
      panel.style.display = open ? "none" : "block";
      if (open) return;
      const found = syncFamily();
      if (!found.family) return;
      const picked = familyLabel(family.value);
      status.textContent = lockedFamily && lockedFamily !== found.family
        ? "The graph model is " + found.name + ". This write stays on " + picked + " until you change it."
        : "The graph model is " + found.name + ". This write uses " + picked + ".";
    });
    write.addEventListener("click", async () => {
      const found = syncFamily();
      write.disabled = true;
      status.textContent = "Writing " + familyLabel(family.value) + ". The picture model leaves the GPU until this finishes.";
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
        const applied = applyPrompts(graphNodes(), graphLinks(), positive.value, negative.value);
        const where = found.name ? " Family came from " + found.name + "." : "";
        status.textContent = describeApply(applied) + " The GPU is free." + where;
      } catch (err) {
        status.textContent = err instanceof Error ? err.message : "The prompt was not written.";
      } finally {
        write.disabled = false;
      }
    });
    use.addEventListener("click", () => {
      const applied = applyPrompts(graphNodes(), graphLinks(), positive.value, negative.value);
      status.textContent = describeApply(applied);
    });
    document.body.append(toggle, panel);
  },
});
