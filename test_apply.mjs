import assert from "node:assert/strict";
import { applyPrompts, detectFamily, familyFromName } from "./web/apply.js";

function widget(name, value = "") {
  return { name, value };
}

function encode(id, title = "") {
  return {
    id,
    type: "CLIPTextEncode",
    title,
    widgets: [widget("text")],
    inputs: [],
    outputs: [{ type: "CONDITIONING" }],
  };
}

assert.equal(familyFromName("z_image_turbo_nvfp4.safetensors"), "z-image");
assert.equal(familyFromName("flux1-dev.safetensors"), "flux");
assert.equal(familyFromName("hassakuXLIllustrious.safetensors"), "illustrious");
assert.equal(familyFromName("epicrealism_pure.safetensors"), "photo");
assert.equal(familyFromName("ponyDiffusion.safetensors"), "");

const clip = encode(1);
const zero = {
  id: 2,
  type: "ConditioningZeroOut",
  widgets: [],
  inputs: [{ name: "conditioning", type: "CONDITIONING", link: 11 }],
  outputs: [{ type: "CONDITIONING" }],
};
const loader = {
  id: 4,
  type: "UNETLoader",
  widgets: [widget("unet_name", "z_image_turbo_nvfp4.safetensors")],
  inputs: [],
  outputs: [{ type: "MODEL" }],
};
const sampler = {
  id: 3,
  type: "KSampler",
  widgets: [],
  inputs: [
    { name: "model", type: "MODEL", link: 14 },
    { name: "positive", type: "CONDITIONING", link: 10 },
    { name: "negative", type: "CONDITIONING", link: 12 },
  ],
  outputs: [],
};
const links = {
  10: { origin_id: 1 },
  11: { origin_id: 1 },
  12: { origin_id: 2 },
  14: { origin_id: 4 },
};
const nodes = [clip, zero, sampler, loader];
const zimage = applyPrompts(nodes, links, "a red teapot in warm light", "bad hands");
assert.deepEqual(zimage.wrote, ["positive"]);
assert.equal(clip.widgets[0].value, "a red teapot in warm light");
assert.match(zimage.note, /zero-out/);
assert.equal(detectFamily(nodes, links).family, "z-image");

const positive = encode(1);
const negative = encode(2, "Negative");
const illustriousSampler = {
  id: 3,
  type: "KSampler",
  widgets: [],
  inputs: [
    { name: "positive", type: "CONDITIONING", link: 1 },
    { name: "negative", type: "CONDITIONING", link: 2 },
  ],
};
const split = applyPrompts(
  [positive, negative, illustriousSampler],
  { 1: { origin_id: 1 }, 2: { origin_id: 2 } },
  "masterpiece, 1girl",
  "worst quality",
);
assert.deepEqual(split.wrote, ["positive", "negative"]);
assert.equal(positive.widgets[0].value, "masterpiece, 1girl");
assert.equal(negative.widgets[0].value, "worst quality");

const flux = {
  id: 8,
  type: "CLIPTextEncodeFlux",
  widgets: [widget("clip_l"), widget("t5xxl"), widget("guidance", 3.5)],
  inputs: [],
  outputs: [{ type: "CONDITIONING" }],
};
const fluxSampler = {
  id: 9,
  type: "KSampler",
  inputs: [
    { name: "positive", type: "CONDITIONING", link: 20 },
    { name: "negative", type: "CONDITIONING", link: 21 },
  ],
};
applyPrompts(
  [flux, { id: 7, type: "ConditioningZeroOut", inputs: [{ name: "conditioning", link: 22 }] }, fluxSampler],
  { 20: { origin_id: 8 }, 21: { origin_id: 7 }, 22: { origin_id: 8 } },
  "a woman in a garden at dawn",
  "",
);
assert.equal(flux.widgets[0].value, "a woman in a garden at dawn");
assert.equal(flux.widgets[1].value, "a woman in a garden at dawn");
assert.equal(flux.widgets[2].value, 3.5);

console.log("apply tests passed");
