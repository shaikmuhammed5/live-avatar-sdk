import type { AvatarBundle } from "../src/index";
import type { RendererPreference } from "../src/runtime/select";
import type { Rig } from "../src/face/rig";
import { rigForBundle } from "../src/runtime/bundle-rig";
import { deformRig, headAffine } from "../src/face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../src/face/params";
import { buildMouthInterior } from "../src/render/mouth";
import { buildEyeOverlays } from "../src/render/eyes";
import { createCanvas2DRenderer } from "../src/render/canvas2d";
import { canCreateWebGL2, createWebGL2Renderer } from "../src/render/webgl2";
import type { Renderer } from "../src/render/types";
import { VISEME_TARGETS } from "../src/visemes/targets";
import type { VisemeId, VisemeTarget } from "../src/visemes/types";
import { visemeFaceParams } from "./viseme-preview";

type ParamKey = keyof FaceParams;
type TargetKey = keyof VisemeTarget;

const PARAM_RANGES: Readonly<Record<ParamKey, readonly [number, number]>> = {
  jawOpen: [0, 1], mouthWide: [0, 1], mouthRound: [0, 1], lipPress: [0, 1], tongueUp: [0, 1], smile: [0, 1],
  lidCloseR: [0, 1], lidCloseL: [0, 1], gazeX: [-1, 1], gazeY: [-1, 1], brow: [-1, 1],
  headTilt: [-0.3, 0.3], headNod: [-0.3, 0.3], headLean: [-1, 1],
};
const TARGET_KEYS: readonly TargetKey[] = ["mouthWide", "mouthRound", "lipPress", "jawOpenMax", "tongueUp"];
const SWEEP_SECONDS = 4;

interface Slider {
  readonly input: HTMLInputElement;
  readonly readout: HTMLSpanElement;
}

function addSlider(grid: HTMLElement, name: string, [min, max]: readonly [number, number], onInput: (v: number) => void): Slider {
  const input = Object.assign(document.createElement("input"), { type: "range", min: String(min), max: String(max), step: "0.01", name });
  const readout = Object.assign(document.createElement("span"), { className: "mono" });
  input.addEventListener("input", () => {
    readout.textContent = Number(input.value).toFixed(2);
    onInput(Number(input.value));
  });
  grid.append(Object.assign(document.createElement("span"), { textContent: name }), input, readout);
  return { input, readout };
}

function setSlider(slider: Slider | undefined, value: number): void {
  if (!slider) return;
  slider.input.value = String(value);
  slider.readout.textContent = value.toFixed(2);
}

interface View {
  readonly renderer: Renderer;
  readonly canvas: HTMLCanvasElement;
  readonly bundle: AvatarBundle;
  readonly rig: Rig;
  readonly verts: Float32Array;
}

function createView(host: HTMLElement, bundle: AvatarBundle, pref: RendererPreference, size: number): View {
  const rig = rigForBundle(bundle);
  const canvas = document.createElement("canvas");
  host.replaceChildren(canvas);
  const useGl = pref !== "canvas2d" && canCreateWebGL2();
  const renderer = useGl ? createWebGL2Renderer() : createCanvas2DRenderer();
  renderer.init(canvas, bundle, rig);
  renderer.resize(size);
  return { renderer, canvas, bundle, rig, verts: new Float32Array(rig.vertexCount * 2) };
}

function drawView(view: View, params: FaceParams): void {
  const { rig, bundle, verts } = view;
  deformRig(rig, params, verts);
  const mouth = buildMouthInterior(rig, verts, params, bundle.manifest.colors, bundle.manifest.teethVisible);
  view.renderer.draw({ vertices: verts, mouth, eyes: buildEyeOverlays(rig, verts, params), opacity: 1, head: headAffine(rig, params, new Float64Array(6)) });
}

export interface ManualPanel {
  readonly enabled: boolean;
  readonly canvas: HTMLCanvasElement | null;
  setEnabled(on: boolean): void;
  setSource(bundle: AvatarBundle, pref: RendererPreference): void;
  jawSweep(): void;
  reset(): void;
  targetsJson(): string;
}

export interface ManualElements {
  readonly host: HTMLElement;
  readonly paramGrid: HTMLElement;
  readonly targetGrid: HTMLElement;
  readonly visemeSelect: HTMLSelectElement;
  readonly previewBox: HTMLInputElement;
}

interface PanelState {
  params: FaceParams;
  targets: Readonly<Record<VisemeId, VisemeTarget>>;
  view: View | null;
  enabled: boolean;
  sweepStart: number | null;
  readonly paramSliders: Map<ParamKey, Slider>;
  readonly targetSliders: Map<TargetKey, Slider>;
}

const visemeOf = (els: ManualElements): VisemeId => els.visemeSelect.value as VisemeId;
const showParams = (st: PanelState): void => st.paramSliders.forEach((slider, key) => setSlider(slider, st.params[key]));
const showTarget = (st: PanelState, els: ManualElements): void =>
  TARGET_KEYS.forEach((k) => setSlider(st.targetSliders.get(k), st.targets[visemeOf(els)][k]));

function buildSliders(st: PanelState, els: ManualElements): void {
  (Object.keys(PARAM_RANGES) as ParamKey[]).forEach((key) =>
    st.paramSliders.set(key, addSlider(els.paramGrid, key, PARAM_RANGES[key], (v) => (st.params = { ...st.params, [key]: v }))),
  );
  TARGET_KEYS.forEach((key) =>
    st.targetSliders.set(key, addSlider(els.targetGrid, key, [0, 1], (v) => {
      const id = visemeOf(els);
      st.targets = { ...st.targets, [id]: Object.freeze({ ...st.targets[id], [key]: v }) };
    })),
  );
  els.visemeSelect.replaceChildren(...Object.keys(VISEME_TARGETS).map((id) => new Option(id, id)));
  els.visemeSelect.addEventListener("change", () => showTarget(st, els));
  showParams(st);
  showTarget(st, els);
}

/** One frame of the manual view: advances a running 0-1-0 jaw sweep, then draws with the slider (or viseme preview) params. */
function manualFrame(st: PanelState, els: ManualElements, now: number): void {
  if (st.sweepStart !== null) {
    const t = (now - st.sweepStart) / 1000 / SWEEP_SECONDS;
    if (t >= 1) st.sweepStart = null;
    st.params = { ...st.params, jawOpen: t >= 1 ? 0 : 1 - Math.abs(1 - 2 * t) };
    setSlider(st.paramSliders.get("jawOpen"), st.params.jawOpen);
  }
  const preview = els.previewBox.checked ? visemeFaceParams(st.targets[visemeOf(els)], st.params.jawOpen) : {};
  if (st.view) drawView(st.view, { ...st.params, ...preview });
}

/** Draws the face from slider values on its own canvas (no runtime, no behaviour) and edits a copy of the viseme table. */
export function createManualPanel(els: ManualElements, size: number): ManualPanel {
  const st: PanelState = {
    params: NEUTRAL_PARAMS,
    targets: VISEME_TARGETS,
    view: null,
    enabled: false,
    sweepStart: null,
    paramSliders: new Map(),
    targetSliders: new Map(),
  };
  buildSliders(st, els);
  const loop = (now: number): void => {
    if (!st.enabled) return;
    manualFrame(st, els, now);
    requestAnimationFrame(loop);
  };
  return {
    get enabled() {
      return st.enabled;
    },
    get canvas() {
      return st.view?.canvas ?? null;
    },
    setEnabled(on) {
      if (on === st.enabled) return;
      st.enabled = on;
      if (on) requestAnimationFrame(loop);
    },
    setSource(bundle, pref) {
      st.view?.renderer.destroy();
      st.view = createView(els.host, bundle, pref, size);
    },
    jawSweep: () => void (st.sweepStart = performance.now()),
    reset() {
      st.params = NEUTRAL_PARAMS;
      showParams(st);
    },
    targetsJson: () => JSON.stringify(st.targets, null, 2),
  };
}
