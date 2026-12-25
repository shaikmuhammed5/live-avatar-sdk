import { beforeAll, describe, expect, it } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { buildRig, type Rig } from "../face/rig";
import { deformRig, headAffine } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { FOREHEAD, RIGHT_EYE } from "../face/indices";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { buildEyeOverlays } from "./eyes";
import { buildMouthInterior } from "./mouth";
import { createCanvas2DRenderer } from "./canvas2d";
import { planMotion } from "./canvas2d-motion";
import type { Frame, Renderer } from "./types";

const SIZE = 640;
const LIP = "#b04a5a";
const UPPER_MID = 13;
const SAMPLE_COUNT = 20;
const PERF_FRAMES = 600;
const PERF_BUDGET_MS = 4000;
const PERF_RUNS = 6;
const MAX_CLIPS = 3;
const HEAD: Partial<FaceParams> = { headTilt: 0.05, headNod: 0.04, headLean: 0.6 };

const manifest: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Fixture",
  image: "fixture.png",
  size: SIZE,
  style: "photo",
  landmarks: "",
  colors: Object.freeze({ lip: LIP, eye: "#2a1c14" }),
  teethVisible: false,
});

type Px = readonly [number, number, number, number];

function pixel(source: CanvasImageSource & { getContext(id: "2d"): unknown }, x: number, y: number): Px {
  const ctx = source.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("no 2d context");
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
  return [r, g, b, a];
}

interface Calls {
  clip: number;
  fill: number;
  drawImage: number;
}

/** Counts context calls on this instance only; instance properties shadow the prototype methods. */
function countCalls(canvas: HTMLCanvasElement): Calls {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D & Record<string, unknown>;
  const calls: Calls = { clip: 0, fill: 0, drawImage: 0 };
  (Object.keys(calls) as (keyof Calls)[]).forEach((name) => {
    const original = (CanvasRenderingContext2D.prototype[name] as (...args: unknown[]) => unknown).bind(ctx);
    ctx[name] = (...args: unknown[]) => {
      calls[name] += 1;
      return original(...args);
    };
  });
  return calls;
}

/** Median per-frame ms over runs: robust to a loaded machine stalling one run. */
function medianFrameMs(renderer: Renderer, canvas: HTMLCanvasElement, frames: readonly Frame[], runs: number): number {
  const per = Math.floor(frames.length / runs);
  const times = Array.from({ length: runs }, (_, r) => {
    const start = performance.now();
    frames.slice(r * per, (r + 1) * per).forEach((frame) => renderer.draw(frame));
    pixel(canvas, 0, 0);
    return (performance.now() - start) / per;
  });
  return [...times].sort((a, b) => a - b)[Math.floor(runs / 2)] ?? Infinity;
}

const luma = ([r, g, b]: Px): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const maxDiff = (a: Px, b: Px): number => Math.max(...a.map((v, k) => Math.abs(v - (b[k] ?? 0))));

describe("createCanvas2DRenderer", () => {
  const texture = fixtureTexture(SIZE);
  const rig: Rig = buildRig(fixtureLandmarks(), SIZE);
  const plan = planMotion(rig);
  const bandTriangles = plan.stretch.reduce((n, f) => n + f, 0);
  let bundle: AvatarBundle;

  const frameFor = (partial: Partial<FaceParams>, opacity = 1): Frame => {
    const p: FaceParams = { ...NEUTRAL_PARAMS, ...partial };
    const vertices = deformRig(rig, p, new Float32Array(rig.vertexCount * 2));
    return {
      vertices,
      mouth: buildMouthInterior(rig, vertices, p, manifest.colors, manifest.teethVisible),
      eyes: buildEyeOverlays(rig, vertices, p),
      opacity,
      head: headAffine(rig, p, new Float64Array(6)),
    };
  };

  const setup = (): { renderer: Renderer; canvas: HTMLCanvasElement } => {
    const canvas = document.createElement("canvas");
    const renderer = createCanvas2DRenderer();
    renderer.init(canvas, bundle, rig);
    renderer.resize(SIZE / window.devicePixelRatio);
    return { renderer, canvas };
  };

  const at = (verts: Float32Array, i: number): readonly [number, number] => [verts[i * 2] ?? 0, verts[i * 2 + 1] ?? 0];

  beforeAll(async () => {
    bundle = Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(texture) });
  });

  it("reports kind canvas2d and accepts an onLost callback", () => {
    const renderer = createCanvas2DRenderer();
    expect(renderer.kind).toBe("canvas2d");
    expect(() => renderer.onLost(() => undefined)).not.toThrow();
  });

  it("sizes the backing store to css size x devicePixelRatio, capped at 768", () => {
    const { renderer, canvas } = setup();
    renderer.resize(300);
    expect(canvas.style.width).toBe("300px");
    expect(canvas.width).toBe(Math.min(768, Math.round(300 * window.devicePixelRatio)));
    renderer.resize(1000);
    expect([canvas.width, canvas.height]).toEqual([768, 768]);
    renderer.destroy();
  });

  it("neutral frame matches source pixels", () => {
    const { renderer, canvas } = setup();
    renderer.draw(frameFor({}));
    const step = Math.floor(468 / SAMPLE_COUNT);
    const diffs = Array.from({ length: SAMPLE_COUNT }, (_, k) => {
      const [x, y] = at(rig.positions, k * step);
      return maxDiff(pixel(canvas, x, y), pixel(texture, x, y));
    });
    expect(Math.max(...diffs)).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("jawOpen 1 makes pixel between 13 and dup 14 dark", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor({ jawOpen: 1 });
    renderer.draw(frame);
    const [x0, y0] = at(frame.vertices, UPPER_MID);
    const [x1, y1] = at(frame.vertices, rig.innerLower[5] ?? 0);
    // 50% down the gap: inside the cavity, below the upper-teeth band and above the tongue.
    const [x, y] = [x0 + 0.5 * (x1 - x0), y0 + 0.5 * (y1 - y0)];
    expect(luma(pixel(texture, x, y))).toBeGreaterThan(0.2);
    expect(luma(pixel(canvas, x, y))).toBeLessThan(0.2);
    renderer.destroy();
  });

  it("jawOpen 1 leaves forehead pixel (10) unchanged", () => {
    const { renderer, canvas } = setup();
    renderer.draw(frameFor({ jawOpen: 1 }));
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(maxDiff(pixel(canvas, x, y + 4), pixel(texture, x, y + 4))).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("jawOpen 1 moves the chin region (warped triangles are drawn)", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor({ jawOpen: 1 });
    renderer.draw(frame);
    const [x, y] = at(frame.vertices, rig.innerLower[5] ?? 0);
    const below = y + 3;
    expect(maxDiff(pixel(canvas, x, below), pixel(texture, x, below))).toBeGreaterThan(20);
    renderer.destroy();
  });

  it("gaze shifts the iris inside the eye overlay", () => {
    const { renderer, canvas } = setup();
    const [cx, cy] = at(rig.positions, RIGHT_EYE.iris[0] ?? 0);
    const [ox] = at(rig.positions, RIGHT_EYE.outer);
    const [ix] = at(rig.positions, RIGHT_EYE.inner);
    const x = cx - 0.15 * Math.abs(ix - ox);
    renderer.draw(frameFor({}));
    const before = luma(pixel(canvas, x, cy));
    renderer.draw(frameFor({ gazeX: 1 }));
    const after = luma(pixel(canvas, x, cy));
    expect(before).toBeLessThan(0.3);
    expect(after).toBeGreaterThan(0.6);
    renderer.destroy();
  });

  it("keeps the iris under the deformed iris centre with headTilt 0.07 and gaze", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor({ headTilt: 0.07, gazeX: 0.5 });
    expect(frame.eyes[0].visible).toBe(true);
    renderer.draw(frame);
    const [x, y] = at(frame.vertices, RIGHT_EYE.iris[0] ?? 0);
    const [rx, ry] = at(rig.positions, RIGHT_EYE.iris[0] ?? 0);
    expect(Math.hypot(x - rx, y - ry)).toBeGreaterThan(8);
    expect(luma(pixel(canvas, x, y))).toBeLessThan(0.2);
    renderer.destroy();
  });

  it("applies frame opacity to the whole frame", () => {
    const { renderer, canvas } = setup();
    renderer.draw(frameFor({ jawOpen: 0.5 }, 0.5));
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(Math.abs((pixel(canvas, x, y + 20)[3] ?? 0) - 128)).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("draw of 600 frames at jawOpen sine stays under 4 s (median of 6 runs)", () => {
    const { renderer, canvas } = setup();
    const frames = Array.from({ length: PERF_FRAMES }, (_, i) => frameFor({ jawOpen: 0.5 + 0.5 * Math.sin(i * 0.1) }));
    expect(medianFrameMs(renderer, canvas, frames, PERF_RUNS) * PERF_FRAMES).toBeLessThan(PERF_BUDGET_MS);
    renderer.destroy();
  });

  it("draw of 600 talking frames with head motion stays under 4 s (median of 6 runs)", () => {
    const { renderer, canvas } = setup();
    const frames = Array.from({ length: PERF_FRAMES }, (_, i) =>
      frameFor({ jawOpen: 0.4 + 0.3 * Math.sin(i * 0.3), mouthWide: 0.3, headTilt: 0.04 * Math.sin(i * 0.05), headNod: 0.03 * Math.cos(i * 0.04), headLean: 0.3 }),
    );
    expect(medianFrameMs(renderer, canvas, frames, PERF_RUNS) * PERF_FRAMES).toBeLessThan(PERF_BUDGET_MS);
    renderer.destroy();
  });

  it("draws a talking head-motion frame without per-triangle clip or drawImage", () => {
    const { renderer, canvas } = setup();
    const calls = countCalls(canvas);
    renderer.draw(frameFor({ ...HEAD, jawOpen: 0.5, lidCloseR: 0.5 }));
    expect(calls.clip).toBeLessThanOrEqual(MAX_CLIPS + 1);
    expect(calls.drawImage).toBeLessThanOrEqual(4);
    expect(calls.fill).toBeGreaterThan(0);
    renderer.destroy();
  });

  it("a head-only frame redraws at most the stretch band triangles", () => {
    const { renderer, canvas } = setup();
    const calls = countCalls(canvas);
    renderer.draw(frameFor(HEAD));
    expect(bandTriangles).toBe(96);
    expect(calls.fill).toBeLessThanOrEqual(bandTriangles);
    renderer.destroy();
  });

  it("a neutral frame draws the base, one head layer and the stretch band", () => {
    const { renderer, canvas } = setup();
    const calls = countCalls(canvas);
    renderer.draw(frameFor({}));
    expect(calls.fill).toBeGreaterThan(0);
    expect(calls.fill).toBeLessThanOrEqual(bandTriangles);
    expect(calls.drawImage).toBe(2);
    expect(calls.clip).toBe(1);
    renderer.destroy();
  });

  it("keeps the canvas corners on the rest portrait under a 4 degree tilt", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor({ headTilt: (4 * Math.PI) / 180 });
    renderer.draw(frame);
    const [x, y] = [2, 2];
    expect(maxDiff(pixel(canvas, x, y), pixel(texture, x, y))).toBeLessThanOrEqual(2);
    expect(pixel(canvas, SIZE - 3, 2)[3]).toBe(255);
    renderer.destroy();
  });

  it("rebuilds its static layers on resize and on context restore", () => {
    const frame = frameFor({ ...HEAD, jawOpen: 0.5 });
    const fresh = (): Uint8ClampedArray => {
      const { renderer, canvas } = setup();
      renderer.resize(320 / window.devicePixelRatio);
      renderer.draw(frame);
      const data = (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height).data;
      renderer.destroy();
      return data;
    };
    const reference = fresh();
    const { renderer, canvas } = setup();
    renderer.draw(frame);
    renderer.resize(320 / window.devicePixelRatio);
    canvas.dispatchEvent(new Event("contextrestored"));
    renderer.draw(frame);
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    expect(data.length).toBe(reference.length);
    expect(data.every((v, k) => Math.abs(v - (reference[k] ?? 0)) <= 1)).toBe(true);
    renderer.destroy();
  });

  it("a frame without a head pose renders the same as one with it, redrawing every moved triangle", () => {
    const frame = frameFor({ ...HEAD, jawOpen: 0.5 });
    const { head: _pose, ...unposed } = frame;
    const posed = setup();
    const bare = setup();
    const calls = countCalls(bare.canvas);
    posed.renderer.draw(frame);
    bare.renderer.draw(unposed);
    expect(calls.fill).toBeGreaterThan(bandTriangles);
    const read = (c: HTMLCanvasElement): Uint8ClampedArray => (c.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data;
    const [a, b] = [read(posed.canvas), read(bare.canvas)];
    const mean = a.reduce((sum, v, k) => sum + Math.abs(v - (b[k] ?? 0)), 0) / a.length / 255;
    expect(mean).toBeLessThan(1 / 255);
    posed.renderer.destroy();
    bare.renderer.destroy();
  });

  it("head motion keeps the forehead texture under the moved forehead vertex", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor(HEAD);
    renderer.draw(frame);
    const [rx, ry] = at(rig.positions, FOREHEAD);
    const [x, y] = at(frame.vertices, FOREHEAD);
    expect(Math.hypot(x - rx, y - ry)).toBeGreaterThan(5);
    expect(maxDiff(pixel(canvas, x, y + 4), pixel(texture, rx, ry + 4))).toBeLessThanOrEqual(24);
    renderer.destroy();
  });
});
