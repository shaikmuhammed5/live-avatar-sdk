import { loadAvatar, type AvatarBundle } from "../src/index";
import { createAvatarFromPhoto } from "../src/create/index";
import { rigForBundle } from "../src/runtime/bundle-rig";
import { deformRig, headAffine } from "../src/face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../src/face/params";
import { buildMouthInterior } from "../src/render/mouth";
import { buildEyeOverlays } from "../src/render/eyes";
import { createCanvas2DRenderer } from "../src/render/canvas2d";
import { createWebGL2Renderer } from "../src/render/webgl2";
import { VISEME_TARGETS } from "../src/visemes/targets";
import { visemeFaceParams } from "./viseme-preview";

// Mouth-crop grid for tuning. Query: ?id=<starter id> (else pick a photo)  &r=canvas2d|webgl  &big=1 (640 backing)  &set=all|jaw
const query = new URLSearchParams(location.search);
const useGl = query.get("r") === "webgl";
const big = query.get("big") === "1";
const set = query.get("set") ?? "all";
const starterId = query.get("id");

type Case = readonly [string, Partial<FaceParams>];

function sweepCases(): Case[] {
  const jaws = [0, 0.05, 0.15, 0.3, 0.5, 0.65, 0.8, 1];
  const cases: Case[] = jaws.map((j) => [j === 0 ? "neutral" : `jaw ${j}`, { jawOpen: j }]);
  if (set !== "all") return cases;
  cases.push(["wide .6 jaw .3", { mouthWide: 0.6, jawOpen: 0.3 }], ["round .7 jaw .3", { mouthRound: 0.7, jawOpen: 0.3 }]);
  for (const [id, target] of Object.entries(VISEME_TARGETS)) cases.push([`v ${id}`, visemeFaceParams(target, 0.5)]);
  return cases;
}

const status = document.getElementById("s") as HTMLDivElement;
const grid = document.getElementById("g") as HTMLDivElement;

function tile(bundle: AvatarBundle, label: string, p: Partial<FaceParams>): HTMLDivElement {
  const rig = rigForBundle(bundle);
  const verts = new Float32Array(rig.positions.length);
  const backing = big ? 640 : 320;
  const scale = backing / rig.size;
  const mx = ((rig.positions[61 * 2] ?? 0) + (rig.positions[291 * 2] ?? 0)) / 2;
  const my = ((rig.positions[13 * 2 + 1] ?? 0) + (rig.positions[14 * 2 + 1] ?? 0)) / 2;
  const cropW = (big ? 1.7 : 2.6) * rig.mouthWidth;
  const cropH = cropW * 0.65;
  const tileW = big ? 420 : 200;
  const params = { ...NEUTRAL_PARAMS, ...p };
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  const renderer = useGl ? createWebGL2Renderer() : createCanvas2DRenderer();
  renderer.init(canvas, bundle, rig);
  renderer.resize(backing / (globalThis.devicePixelRatio || 1));
  deformRig(rig, params, verts);
  const { colors, teethVisible } = bundle.manifest;
  renderer.draw({ vertices: verts, mouth: buildMouthInterior(rig, verts, params, colors, teethVisible), eyes: buildEyeOverlays(rig, verts, params), opacity: 1, head: headAffine(rig, params, new Float64Array(6)) });
  const crop = document.createElement("canvas");
  [crop.width, crop.height] = [tileW, Math.round(tileW * 0.65)];
  crop.getContext("2d")?.drawImage(canvas, (mx - cropW / 2) * scale, (my - cropH * 0.42) * scale, cropW * scale, cropH * scale, 0, 0, crop.width, crop.height);
  renderer.destroy();
  canvas.remove();
  const box = document.createElement("div");
  box.append(crop, Object.assign(document.createElement("div"), { textContent: `${label} ${useGl ? "gl" : "2d"}` }));
  return box;
}

function run(bundle: AvatarBundle): void {
  grid.replaceChildren(...sweepCases().map(([label, p]) => tile(bundle, label, p)));
  status.textContent = "done";
}

async function fromStarter(id: string): Promise<void> {
  status.textContent = `loading ${id}`;
  run(await loadAvatar(`${__AVATARS_BASE__}realistic/${id}/avatar.json`));
}

const input = document.getElementById("f") as HTMLInputElement;
input.addEventListener("change", () => {
  const file = input.files?.[0];
  if (!file) return;
  void createAvatarFromPhoto(file, { removeBackground: false }).then((r) => (r.ok ? run(r.bundle) : (status.textContent = "rejected")));
});

if (starterId) fromStarter(starterId).catch((error: unknown) => (status.textContent = `failed: ${String(error)}`));
