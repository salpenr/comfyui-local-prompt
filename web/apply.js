const LOADER_WIDGETS = ["unet_name", "ckpt_name"];
const TEXT_WIDGETS = ["text", "clip_l", "t5xxl"];
const CONDITIONING_NAMES = new Set(["positive", "negative", "conditioning"]);

export function familyFromName(name) {
  const text = String(name || "").toLowerCase();
  if (/z[_-]?image|zimage/.test(text)) return "z-image";
  if (text.includes("flux")) return "flux";
  if (/illustrious|hassaku|noobai|noob-ai|wai[_-]?nsfw|wai[_-]?illustrious/.test(text)) return "illustrious";
  if (/epicrealism|juggernaut|realvis|cyberrealistic|photon/.test(text)) return "photo";
  return "";
}

function widgetText(node, names) {
  for (const widget of node?.widgets || []) {
    if (names.includes(widget.name) && widget.value) return String(widget.value);
  }
  return "";
}

function kindOf(node) {
  return node?.type || node?.comfyClass || "";
}

function isSampler(node) {
  const kind = kindOf(node);
  return kind === "KSampler" || kind === "KSamplerAdvanced";
}

function isZeroOut(node) {
  return kindOf(node) === "ConditioningZeroOut";
}

function isTextEncode(node) {
  const kind = kindOf(node);
  if (kind === "CLIPTextEncode" || kind === "CLIPTextEncodeFlux" || kind === "CLIPTextEncodeSDXL") return true;
  const hasText = (node?.widgets || []).some((widget) => TEXT_WIDGETS.includes(widget.name));
  const hasConditioning = (node?.outputs || []).some((output) => output.type === "CONDITIONING");
  return hasText && hasConditioning;
}

export function originOf(links, linkId) {
  if (linkId == null || links == null) return null;
  let link = null;
  if (typeof links.get === "function") link = links.get(linkId) ?? links.get(String(linkId));
  else if (Array.isArray(links)) {
    link = links.find((item) => (Array.isArray(item) ? item[0] === linkId : item?.id === linkId));
  } else link = links[linkId];
  if (!link) return null;
  if (Array.isArray(link)) return link[1];
  return link.origin_id ?? link.originId ?? null;
}

function nodeById(nodes, id) {
  return nodes.find((node) => node.id === id) || null;
}

function nodeByLink(nodes, links, linkId) {
  const origin = originOf(links, linkId);
  if (origin == null) return null;
  return nodeById(nodes, origin);
}

function followsConditioning(input) {
  if (!input) return false;
  if (CONDITIONING_NAMES.has(input.name)) return true;
  return input.type === "CONDITIONING";
}

function collectEncodes(nodes, links, node, seen, found, depth) {
  if (!node || depth > 12 || seen.has(node.id)) return;
  seen.add(node.id);
  if (isZeroOut(node)) {
    found.zeroed = true;
    return;
  }
  if (isTextEncode(node)) {
    found.nodes.push(node);
    return;
  }
  for (const input of node.inputs || []) {
    if (!followsConditioning(input)) continue;
    collectEncodes(nodes, links, nodeByLink(nodes, links, input.link), seen, found, depth + 1);
  }
}

function encodesFrom(nodes, links, start) {
  const found = { nodes: [], zeroed: false };
  collectEncodes(nodes, links, start, new Set(), found, 0);
  return found;
}

export function loaderOnSampler(nodes, links, sampler) {
  const modelInput = (sampler.inputs || []).find((input) => input.name === "model");
  let node = nodeByLink(nodes, links, modelInput?.link);
  const seen = new Set();
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const name = widgetText(node, LOADER_WIDGETS);
    if (name) return name;
    const next = (node.inputs || []).find((input) => input.name === "model");
    node = next ? nodeByLink(nodes, links, next.link) : null;
  }
  return "";
}

export function detectFamily(nodes, links) {
  const list = nodes || [];
  for (const sampler of list.filter(isSampler)) {
    const name = loaderOnSampler(list, links, sampler);
    const family = familyFromName(name);
    if (family) return { family, name };
  }
  for (const node of list) {
    const name = widgetText(node, LOADER_WIDGETS);
    const family = familyFromName(name);
    if (family) return { family, name };
  }
  return { family: "", name: "" };
}

function writeWidgets(node, value) {
  let wrote = false;
  for (const widget of node.widgets || []) {
    if (!TEXT_WIDGETS.includes(widget.name)) continue;
    widget.value = value;
    if (typeof widget.callback === "function") widget.callback(value);
    wrote = true;
  }
  return wrote;
}

export function applyPrompts(nodes, links, positive, negative) {
  const list = nodes || [];
  const sampler = list.find(isSampler) || null;
  let positiveNodes = [];
  let negativeNodes = [];
  let negativeZeroed = false;
  if (sampler) {
    const positiveInput = (sampler.inputs || []).find((input) => input.name === "positive");
    const negativeInput = (sampler.inputs || []).find((input) => input.name === "negative");
    const positiveFound = encodesFrom(list, links, nodeByLink(list, links, positiveInput?.link));
    const negativeFound = encodesFrom(list, links, nodeByLink(list, links, negativeInput?.link));
    positiveNodes = positiveFound.nodes;
    negativeZeroed = negativeFound.zeroed;
    const positiveIds = new Set(positiveNodes.map((node) => node.id));
    negativeNodes = negativeFound.nodes.filter((node) => !positiveIds.has(node.id));
  }
  if (!positiveNodes.length) {
    const encodes = list.filter(isTextEncode);
    const selected = encodes.filter((node) => node.selected);
    positiveNodes = selected.length ? [selected[0]] : encodes.filter((node) => !/negative/i.test(node.title || "")).slice(0, 1);
    if (!positiveNodes.length && encodes.length) positiveNodes = [encodes[0]];
    if (!negativeNodes.length) {
      negativeNodes = encodes.filter((node) => /negative/i.test(node.title || "") && !positiveNodes.includes(node));
    }
  }
  const wrote = [];
  if (positive && positiveNodes.some((node) => writeWidgets(node, positive))) wrote.push("positive");
  if (negative && negativeNodes.some((node) => writeWidgets(node, negative))) wrote.push("negative");
  let note = "";
  if (negative && negativeZeroed && !wrote.includes("negative")) {
    note = "The negative input is a zero-out, so that text stayed in the panel.";
  } else if (negative && !wrote.includes("negative")) {
    note = "No separate negative encode is wired, so that text stayed in the panel.";
  }
  return { wrote, note };
}
