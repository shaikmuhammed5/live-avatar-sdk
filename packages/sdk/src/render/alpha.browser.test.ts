import { afterEach, describe, expect, it } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { buildRig, type Rig } from "../face/rig";
import { rigForBundle } from "../runtime/bundle-rig";
import { deformRig, headAffine } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { CHIN, FACE_OVAL, FOREHEAD } from "../face/indices";
import { fixtureLandmarks } from "../testing/fixture";
import { buildEyeOverlays } from "./eyes";
import { buildMouthInterior } from "./mouth";
import { createCanvas2DRenderer } from "./canvas2d";
import { createWebGL2Renderer } from "./webgl2";
import { HEAD_POINTS } from "../face/head-region";
import type { Renderer } from "./types";

const SIZE = 640;
const TILT = (4 * Math.PI) / 180;
const STEP = 2;
const EDGE_PX = 3;
const CHIN_MARGIN_PX = 12;
const GHOST_ALPHA = 8;
const SOLID_ALPHA = 250;
const FIXED_MAX_DIFF = 6;
/** Margin (px) beyond the head ring and the outer ring for the see-through band. */
const BAND_MARGIN_PX = 3;
const STRIPE_PX = 6;
const HEAD_RING = 478 + 9;
const OUTER_RING = HEAD_RING + HEAD_POINTS;
/** Background checked this many face widths outside the head contour must stay identical to rest. */
const STILL_GAP = 0.3;
const STILL_MAX_DIFF = 0;
const OPAQUE_TIMEOUT_MS = 60_000;
/** Head pixels checked this far (px) inside the moved head ring, where a folded stretch band would show. */
const RIM_PX: readonly [number, number] = [2, 16];
const RIM_DIFF = 96;
/** Partial-alpha silhouette pixels where padded neck-band triangles overlap the head layer (canvas2d) or bilinear edges (webgl). */
const MAX_OFF_PIXELS = 100;

const manifest: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Alpha fixture",
  image: "alpha.png",
  size: SIZE,
  style: "photo",
  landmarks: "",
  colors: Object.freeze({ lip: "#b04a5a", eye: "#2a1c14" }),
  teethVisible: false,
});

/** Background-removed portrait: hair cap and face oval on a fully transparent stage, plus a neck block below the chin. */
function alphaPortrait(): OffscreenCanvas {
  const lm = fixtureLandmarks();
  const pt = (i: number): readonly [number, number] => [(lm[i * 2] ?? 0) * SIZE, (lm[i * 2 + 1] ?? 0) * SIZE];
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  const [top, chin] = [pt(FOREHEAD), pt(CHIN)];
  ctx.fillStyle = "#3b2a20";
  ctx.beginPath();
  ctx.ellipse(top[0], top[1] + 30, 150, 110, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c98f6a";
  ctx.fillRect(chin[0] - 45, chin[1] - 40, 90, SIZE - chin[1] + 40);
  ctx.fillStyle = "#d9a782";
  ctx.beginPath();
  FACE_OVAL.map(pt).forEach(([x, y], k) => (k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
  return canvas;
}

/** Opaque high-contrast stage: dark and light diagonal stripes edge to edge. */
function opaquePortrait(): OffscreenCanvas {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  for (let k = -SIZE; k < SIZE * 2; k += STRIPE_PX * 2) {
    ctx.fillStyle = "#101010";
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + STRIPE_PX, 0);
    ctx.lineTo(k + STRIPE_PX - SIZE, SIZE);
    ctx.lineTo(k - SIZE, SIZE);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f0f0f0";
    ctx.beginPath();
    ctx.moveTo(k + STRIPE_PX, 0);
    ctx.lineTo(k + STRIPE_PX * 2, 0);
    ctx.lineTo(k + STRIPE_PX * 2 - SIZE, SIZE);
    ctx.lineTo(k + STRIPE_PX - SIZE, SIZE);
    ctx.closePath();
    ctx.fill();
  }
  return canvas;
}

function segmentDistance(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

type Pt = readonly [number, number];

function inPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let hit = false;
  poly.forEach((a, k) => {
    const b = poly[(k + 1) % poly.length] ?? a;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) hit = !hit;
  });
  return hit;
}

function polygonDistance(p: Pt, poly: readonly Pt[]): number {
  return Math.min(...poly.map((a, k) => segmentDistance(p, a, poly[(k + 1) % poly.length] ?? a)));
}

const ring = (pts: Float32Array, start: number): readonly Pt[] => Array.from({ length: HEAD_POINTS }, (_, k) => [pts[(start + k) * 2] ?? 0, pts[(start + k) * 2 + 1] ?? 0]);

interface Pixel {
  readonly x: number;
  readonly y: number;
}

/** Band: every pixel near the head ring (rest or moved) or the outer ring, or between the moved head ring and the outer ring. Still: every other pixel (2 px grid) far outside the rest head ring. */
function classify(rest: Float32Array, moved: Float32Array, faceWidth: number): { readonly band: readonly Pixel[]; readonly still: readonly Pixel[] } {
  const [head, outer, movedHead] = [ring(rest, HEAD_RING), ring(rest, OUTER_RING), ring(moved, HEAD_RING)];
  const band: Pixel[] = [];
  const still: Pixel[] = [];
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const p: Pt = [x + 0.5, y + 0.5];
      const nearHead = polygonDistance(p, head) <= BAND_MARGIN_PX || polygonDistance(p, movedHead) <= BAND_MARGIN_PX;
      if (nearHead || (inPolygon(p, outer) && !inPolygon(p, movedHead)) || polygonDistance(p, outer) <= BAND_MARGIN_PX) band.push({ x, y });
      if (x % 2 === 0 && y % 2 === 0 && !inPolygon(p, head) && polygonDistance(p, head) >= STILL_GAP * faceWidth) still.push({ x, y });
    }
  }
  return { band, still };
}

function readPixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const copy = new OffscreenCanvas(canvas.width, canvas.height);
  const ctx = copy.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.drawImage(canvas, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

const faceWidth = (): number => {
  const xs = FACE_OVAL.map((i) => (fixtureLandmarks()[i * 2] ?? 0) * SIZE);
  return Math.max(...xs) - Math.min(...xs);
};

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

type RigOf = (bundle: AvatarBundle) => Rig;
const plainRig: RigOf = (bundle) => buildRig(bundle.landmarks, SIZE);

async function render(
  create: () => Renderer,
  p: FaceParams,
  texture = alphaPortrait(),
  rigOf: RigOf = plainRig,
): Promise<{ readonly out: Uint8ClampedArray; readonly source: Uint8ClampedArray; readonly vertices: Float32Array; readonly rest: Float32Array; readonly rig: Rig }> {
  const bundle: AvatarBundle = Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(texture) });
  const rig = rigOf(bundle);
  const canvas = document.createElement("canvas");
  const renderer = create();
  renderer.init(canvas, bundle, rig);
  renderer.resize(SIZE / window.devicePixelRatio);
  cleanups.push(() => renderer.destroy());
  const vertices = deformRig(rig, p, new Float32Array(rig.vertexCount * 2));
  renderer.draw({
    vertices,
    mouth: buildMouthInterior(rig, vertices, p, manifest.colors, false),
    eyes: buildEyeOverlays(rig, vertices, p),
    opacity: 1,
    head: headAffine(rig, p, new Float64Array(6)),
  });
  const source = texture.getContext("2d")?.getImageData(0, 0, SIZE, SIZE).data ?? new Uint8ClampedArray(0);
  return { out: readPixels(canvas), source, vertices, rest: rig.positions, rig };
}

/** Smallest and largest texture alpha within EDGE_PX of (x, y). */
function nearAlpha(source: Uint8ClampedArray, x: number, y: number): readonly [number, number] {
  let [min, max] = [255, 0];
  for (let dy = -EDGE_PX; dy <= EDGE_PX; dy += 1) {
    for (let dx = -EDGE_PX; dx <= EDGE_PX; dx += 1) {
      const [sx, sy] = [Math.round(x + dx), Math.round(y + dy)];
      const alpha = sx < 0 || sy < 0 || sx >= SIZE || sy >= SIZE ? 0 : (source[(sy * SIZE + sx) * 4 + 3] ?? 0);
      [min, max] = [Math.min(min, alpha), Math.max(max, alpha)];
    }
  }
  return [min, max];
}

interface Check {
  readonly vacated: number;
  readonly covered: number;
  /** Up to 20 offending samples as [x, y, alpha]: alpha above GHOST_ALPHA where vacated, below SOLID_ALPHA where covered. */
  readonly bad: readonly (readonly [number, number, number])[];
}

/** Above the chin the head moves rigidly: where the rest silhouette was and the moved one is not, alpha must stay 0, and the moved silhouette must stay solid. */
function checkGhosts(out: Uint8ClampedArray, source: Uint8ClampedArray, m: Float64Array): Check {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = Array.from(m);
  const det = a * d - b * c;
  const chinY = (fixtureLandmarks()[CHIN * 2 + 1] ?? 0) * SIZE - CHIN_MARGIN_PX;
  const bad: [number, number, number][] = [];
  let [vacated, covered] = [0, 0];
  for (let y = 0; y < chinY; y += STEP) {
    for (let x = 0; x < SIZE; x += STEP) {
      const [px, py] = [x + 0.5 - e, y + 0.5 - f];
      const [lo, hi] = nearAlpha(source, (d * px - c * py) / det, (a * py - b * px) / det);
      const alpha = out[(y * SIZE + x) * 4 + 3] ?? 0;
      const isVacated = hi === 0 && (source[(y * SIZE + x) * 4 + 3] ?? 0) > 0;
      const isCovered = lo === 255;
      vacated += isVacated ? 1 : 0;
      covered += isCovered ? 1 : 0;
      if (((isVacated && alpha > GHOST_ALPHA) || (isCovered && alpha < SOLID_ALPHA)) && bad.length < 20) bad.push([x, y, alpha]);
    }
  }
  return { vacated, covered, bad };
}

describe.each([
  ["canvas2d", createCanvas2DRenderer],
  ["webgl", createWebGL2Renderer],
] as const)("%s on a transparent portrait", (_name, create) => {
  it("shows no rest-pose ghost where the head moved away at 4 degrees tilt", async () => {
    const p: FaceParams = { ...NEUTRAL_PARAMS, headTilt: TILT };
    const { out, source } = await render(create, p);
    const result = checkGhosts(out, source, headAffine(buildRig(fixtureLandmarks(), SIZE), p, new Float64Array(6)));
    expect(result.vacated).toBeGreaterThan(200);
    expect(result.covered).toBeGreaterThan(5000);
    expect(result.bad).toEqual([]);
  });

  it("through rigForBundle (the shipped hair contour): no ghost at +4 degrees and the background stays unchanged", async () => {
    const p: FaceParams = { ...NEUTRAL_PARAMS, headTilt: TILT };
    const still = await render(create, NEUTRAL_PARAMS, alphaPortrait(), rigForBundle);
    const { out, source, vertices, rest, rig } = await render(create, p, alphaPortrait(), rigForBundle);
    const fallbackRing = buildRig(fixtureLandmarks(), SIZE).positions.slice(HEAD_RING * 2, OUTER_RING * 2);
    expect(rest.slice(HEAD_RING * 2, OUTER_RING * 2)).not.toEqual(fallbackRing);
    const ghosts = checkGhosts(out, source, headAffine(rig, p, new Float64Array(6)));
    expect(ghosts.vacated).toBeGreaterThan(200);
    expect(ghosts.covered).toBeGreaterThan(5000);
    expect(ghosts.bad).toEqual([]);
    const { still: background } = classify(rest, vertices, faceWidth());
    const changed = background.filter(({ x, y }) => {
      const k = (y * SIZE + x) * 4;
      return [0, 1, 2, 3].some((ch) => Math.abs((out[k + ch] ?? 0) - (still.out[k + ch] ?? 0)) > STILL_MAX_DIFF);
    });
    expect(background.length).toBeGreaterThan(0.075 * SIZE * SIZE);
    expect(changed.slice(0, 10)).toEqual([]);
  }, OPAQUE_TIMEOUT_MS);

  it("keeps a neutral frame equal to the texture (premultiplied), transparent stage included", async () => {
    const { out, source } = await render(create, NEUTRAL_PARAMS);
    const premultiplied = (data: Uint8ClampedArray, k: number, ch: number): number => (ch === 3 ? (data[k + 3] ?? 0) : ((data[k + ch] ?? 0) * (data[k + 3] ?? 0)) / 255);
    let off = 0;
    for (let k = 0; k < out.length; k += 4) {
      let worst = 0;
      for (let ch = 0; ch < 4; ch += 1) worst = Math.max(worst, Math.abs(premultiplied(out, k, ch) - premultiplied(source, k, ch)));
      off += worst > FIXED_MAX_DIFF ? 1 : 0;
    }
    expect(off).toBeLessThanOrEqual(MAX_OFF_PIXELS);
  });
});

describe.each([
  ["canvas2d", createCanvas2DRenderer],
  ["webgl", createWebGL2Renderer],
] as const)("%s on an opaque portrait", (_name, create) => {
  it.each([
    ["+4 degrees", { headTilt: TILT }],
    ["-4 degrees", { headTilt: -TILT }],
    ["a nod with lean", { headNod: 0.3, headLean: 1 }],
  ])("moves only the head at %s: the background stays identical to rest and nothing is see-through", async (_label, pose) => {
    const still = await render(create, NEUTRAL_PARAMS, opaquePortrait());
    const { out, vertices, rest } = await render(create, { ...NEUTRAL_PARAMS, ...pose }, opaquePortrait());
    const { band, still: background } = classify(rest, vertices, faceWidth());
    const corners = [{ x: 0, y: 0 }, { x: SIZE - 1, y: 0 }, { x: 0, y: SIZE - 1 }, { x: SIZE - 1, y: SIZE - 1 }];
    const changed = [...corners, ...background].filter(({ x, y }) => {
      const k = (y * SIZE + x) * 4;
      return [0, 1, 2, 3].some((ch) => Math.abs((out[k + ch] ?? 0) - (still.out[k + ch] ?? 0)) > STILL_MAX_DIFF);
    });
    expect(background.length).toBeGreaterThan(0.075 * SIZE * SIZE);
    expect(changed.slice(0, 10)).toEqual([]);
    const seeThrough = band.filter(({ x, y }) => (out[(y * SIZE + x) * 4 + 3] ?? 0) < 255);
    expect(band.length).toBeGreaterThan(SIZE * 8);
    expect(seeThrough.slice(0, 10)).toEqual([]);
    const moved = band.filter(({ x, y }) => [0, 1, 2].some((ch) => (out[(y * SIZE + x) * 4 + ch] ?? 0) !== (still.out[(y * SIZE + x) * 4 + ch] ?? 0)));
    expect(moved.length).toBeGreaterThan(100);
  }, OPAQUE_TIMEOUT_MS);

  it.each([
    ["+4 degrees", { headTilt: TILT }],
    ["-4 degrees", { headTilt: -TILT }],
  ])("keeps the head rim on the moved portrait at %s, where the stretch band folds under it", async (_label, pose) => {
    const p = { ...NEUTRAL_PARAMS, ...pose };
    const { out, vertices } = await render(create, p, opaquePortrait());
    const m = headAffine(buildRig(fixtureLandmarks(), SIZE), p, new Float64Array(6));
    const ref = new OffscreenCanvas(SIZE, SIZE);
    const rctx = ref.getContext("2d");
    if (!rctx) throw new Error("no 2d context");
    rctx.setTransform(m[0] ?? 1, m[1] ?? 0, m[2] ?? 0, m[3] ?? 1, m[4] ?? 0, m[5] ?? 0);
    rctx.drawImage(opaquePortrait(), 0, 0);
    const expected = rctx.getImageData(0, 0, SIZE, SIZE).data;
    const head = ring(vertices, HEAD_RING);
    let [rim, off] = [0, 0];
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const c: Pt = [x + 0.5, y + 0.5];
        const d = polygonDistance(c, head);
        if (!inPolygon(c, head) || d < RIM_PX[0] || d > RIM_PX[1]) continue;
        rim += 1;
        const k = (y * SIZE + x) * 4;
        off += [0, 1, 2].some((ch) => Math.abs((out[k + ch] ?? 0) - (expected[k + ch] ?? 0)) > RIM_DIFF) ? 1 : 0;
      }
    }
    expect(rim).toBeGreaterThan(SIZE * 10);
    expect(off).toBe(0);
  }, OPAQUE_TIMEOUT_MS);
});
