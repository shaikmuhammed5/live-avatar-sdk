import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AvatarError } from "../core/errors";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { buildRig, type Rig } from "../face/rig";
import { deformRig, headAffine } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { FOREHEAD, RIGHT_EYE } from "../face/indices";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { buildEyeOverlays } from "./eyes";
import { buildMouthInterior } from "./mouth";
import { createCanvas2DRenderer } from "./canvas2d";
import { canCreateWebGL2, createWebGL2Renderer } from "./webgl2";
import type { Frame, Renderer } from "./types";

const SIZE = 640;
const HALF_BACKING = 320;
const LIP = "#b04a5a";
const UPPER_MID = 13;
const SAMPLE_COUNT = 20;
const MESH_POINTS = 468;
const AGREE_LIMIT = 6 / 255;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

interface Pixels {
  readonly width: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** Reads the WebGL drawing buffer top-down; must run in the same task as draw. */
function glPixels(canvas: HTMLCanvasElement): Pixels {
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("no webgl2 context");
  const { width, height } = canvas;
  const raw = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const data = new Uint8Array(raw.length);
  for (let y = 0; y < height; y += 1) data.set(raw.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
  return { width, data };
}

function ctxPixels(source: HTMLCanvasElement | OffscreenCanvas): Pixels {
  const ctx = source.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("no 2d context");
  return { width: source.width, data: ctx.getImageData(0, 0, source.width, source.height).data };
}

function px(p: Pixels, x: number, y: number): Px {
  const i = (Math.round(y) * p.width + Math.round(x)) * 4;
  return [p.data[i] ?? 0, p.data[i + 1] ?? 0, p.data[i + 2] ?? 0, p.data[i + 3] ?? 0];
}

const luma = ([r, g, b]: Px): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const maxDiff = (a: Px, b: Px): number => Math.max(...a.map((v, k) => Math.abs(v - (b[k] ?? 0))));

function meanAbsDiff(a: Pixels, b: Pixels, box: readonly [number, number, number, number]): number {
  const [x0, y0, x1, y1] = box;
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * a.width + x) * 4;
      for (let c = 0; c < 4; c += 1) sum += Math.abs((a.data[i + c] ?? 0) - (b.data[i + c] ?? 0));
      count += 4;
    }
  }
  return sum / count / 255;
}

describe("createWebGL2Renderer", () => {
  const texture = fixtureTexture(SIZE);
  const source = ctxPixels(texture);
  const rig: Rig = buildRig(fixtureLandmarks(), SIZE);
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

  const setup = (create: () => Renderer = createWebGL2Renderer, backing = SIZE): { renderer: Renderer; canvas: HTMLCanvasElement } => {
    const canvas = document.createElement("canvas");
    const renderer = create();
    renderer.init(canvas, bundle, rig);
    renderer.resize(backing / window.devicePixelRatio);
    return { renderer, canvas };
  };

  const at = (verts: Float32Array, i: number): readonly [number, number] => [verts[i * 2] ?? 0, verts[i * 2 + 1] ?? 0];

  const faceBox = (scale: number): readonly [number, number, number, number] => {
    const xs = Array.from({ length: MESH_POINTS }, (_, i) => (rig.positions[i * 2] ?? 0) * scale);
    const ys = Array.from({ length: MESH_POINTS }, (_, i) => (rig.positions[i * 2 + 1] ?? 0) * scale);
    return [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))];
  };

  const loopBox = (loop: Float32Array): readonly [number, number, number, number] => {
    const xs = Array.from({ length: loop.length / 2 }, (_, k) => loop[k * 2] ?? 0);
    const ys = Array.from({ length: loop.length / 2 }, (_, k) => loop[k * 2 + 1] ?? 0);
    return [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))];
  };

  const lostOnce = (renderer: Renderer): Promise<void> => new Promise((resolve) => renderer.onLost(resolve));

  beforeAll(async () => {
    bundle = Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(texture) });
  });

  it("canCreateWebGL2 reports support and kind is webgl", () => {
    expect(canCreateWebGL2()).toBe(true);
    expect(createWebGL2Renderer().kind).toBe("webgl");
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
    const out = glPixels(canvas);
    const step = Math.floor(MESH_POINTS / SAMPLE_COUNT);
    const diffs = Array.from({ length: SAMPLE_COUNT }, (_, k) => {
      const [x, y] = at(rig.positions, k * step);
      return maxDiff(px(out, x, y), px(source, x, y));
    });
    expect(Math.max(...diffs)).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("jawOpen 1 makes pixel between 13 and dup 14 dark", () => {
    const { renderer, canvas } = setup();
    const frame = frameFor({ jawOpen: 1 });
    renderer.draw(frame);
    const out = glPixels(canvas);
    const [x0, y0] = at(frame.vertices, UPPER_MID);
    const [x1, y1] = at(frame.vertices, rig.innerLower[5] ?? 0);
    const [x, y] = [x0 + 0.5 * (x1 - x0), y0 + 0.5 * (y1 - y0)];
    expect(luma(px(source, x, y))).toBeGreaterThan(0.2);
    expect(luma(px(out, x, y))).toBeLessThan(0.2);
    renderer.destroy();
  });

  it("jawOpen 1 leaves forehead pixel (10) unchanged", () => {
    const { renderer, canvas } = setup();
    renderer.draw(frameFor({ jawOpen: 1 }));
    const out = glPixels(canvas);
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(maxDiff(px(out, x, y + 4), px(source, x, y + 4))).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("gaze shifts the iris inside the eye overlay", () => {
    const { renderer, canvas } = setup();
    const [cx, cy] = at(rig.positions, RIGHT_EYE.iris[0] ?? 0);
    const [ox] = at(rig.positions, RIGHT_EYE.outer);
    const [ix] = at(rig.positions, RIGHT_EYE.inner);
    const x = cx - 0.15 * Math.abs(ix - ox);
    renderer.draw(frameFor({}));
    const before = luma(px(glPixels(canvas), x, cy));
    renderer.draw(frameFor({ gazeX: 1 }));
    const after = luma(px(glPixels(canvas), x, cy));
    expect(before).toBeLessThan(0.3);
    expect(after).toBeGreaterThan(0.6);
    renderer.destroy();
  });

  it.each(["default", "none"] as const)("uploads a %s-premultiplied portrait premultiplied and composites it once", async (premultiplyAlpha) => {
    const translucent = new OffscreenCanvas(SIZE, SIZE);
    const ctx = translucent.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "rgba(200, 100, 50, 0.5)";
    ctx.fillRect(0, 0, SIZE, SIZE);
    const canvas = document.createElement("canvas");
    const renderer = createWebGL2Renderer();
    renderer.init(canvas, { ...bundle, image: await createImageBitmap(translucent, { premultiplyAlpha }) }, rig);
    renderer.resize(SIZE / window.devicePixelRatio);
    renderer.draw(frameFor({}));
    const [x, y] = at(rig.positions, FOREHEAD);
    const out = glPixels(canvas);
    expect(maxDiff(px(out, x, y + 20), [100, 50, 25, 128])).toBeLessThanOrEqual(1);
    expect(maxDiff(px(out, 2, 2), [100, 50, 25, 128])).toBeLessThanOrEqual(1);
    renderer.destroy();
  });

  it("uploads through a document canvas when OffscreenCanvas is missing", async () => {
    const translucent = new OffscreenCanvas(SIZE, SIZE);
    const ctx = translucent.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "rgba(200, 100, 50, 0.5)";
    ctx.fillRect(0, 0, SIZE, SIZE);
    const image = await createImageBitmap(translucent, { premultiplyAlpha: "none" });
    vi.stubGlobal("OffscreenCanvas", undefined);
    const canvas = document.createElement("canvas");
    const renderer = createWebGL2Renderer();
    renderer.init(canvas, { ...bundle, image }, rig);
    renderer.resize(SIZE / window.devicePixelRatio);
    renderer.draw(frameFor({}));
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(maxDiff(px(glPixels(canvas), x, y + 20), [100, 50, 25, 128])).toBeLessThanOrEqual(1);
    renderer.destroy();
  });

  it("fails init with NO_RENDERER instead of uploading a blank texture when the 2D copy context is unavailable", () => {
    vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);
    const renderer = createWebGL2Renderer();
    let caught: unknown = null;
    try {
      renderer.init(document.createElement("canvas"), bundle, rig);
    } catch (error) {
      caught = error;
    }
    renderer.destroy();
    expect(caught).toBeInstanceOf(AvatarError);
    expect((caught as AvatarError).code).toBe("NO_RENDERER");
  });

  it("applies frame opacity to the whole frame", () => {
    const { renderer, canvas } = setup();
    renderer.draw(frameFor({ jawOpen: 0.5 }, 0.5));
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(Math.abs((px(glPixels(canvas), x, y + 20)[3] ?? 0) - 128)).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("webgl and canvas2d outputs agree at jawOpen 0.5", () => {
    const frame = frameFor({ jawOpen: 0.5, gazeX: 0.5, headTilt: 0.05 });
    const gl = setup();
    const c2d = setup(createCanvas2DRenderer);
    gl.renderer.draw(frame);
    c2d.renderer.draw(frame);
    const [out, reference] = [glPixels(gl.canvas), ctxPixels(c2d.canvas)];
    expect(meanAbsDiff(out, reference, faceBox(1))).toBeLessThan(AGREE_LIMIT);
    expect(meanAbsDiff(out, reference, loopBox(frame.mouth.loop))).toBeLessThan(AGREE_LIMIT);
    gl.renderer.destroy();
    c2d.renderer.destroy();
  });

  it("webgl and canvas2d outputs agree at jawOpen 0.6 (teeth, tongue, shadow and rim)", () => {
    const frame = frameFor({ jawOpen: 0.6, tongueUp: 0.3 });
    expect(frame.mouth.upperTeeth?.alpha).toBe(1);
    expect(frame.mouth.tongue.alpha).toBeGreaterThan(0);
    expect(frame.mouth.rim.alpha).toBeGreaterThan(0);
    const gl = setup();
    const c2d = setup(createCanvas2DRenderer);
    gl.renderer.draw(frame);
    c2d.renderer.draw(frame);
    const [out, reference] = [glPixels(gl.canvas), ctxPixels(c2d.canvas)];
    expect(meanAbsDiff(out, reference, faceBox(1))).toBeLessThan(AGREE_LIMIT);
    expect(meanAbsDiff(out, reference, loopBox(frame.mouth.loop))).toBeLessThan(AGREE_LIMIT);
    gl.renderer.destroy();
    c2d.renderer.destroy();
  });

  it("webgl and canvas2d agree with head nod, lean and tilt while talking and blinking", () => {
    const frame = frameFor({ jawOpen: 0.5, mouthWide: 0.3, headTilt: -0.05, headNod: 0.05, headLean: 0.6, lidCloseR: 0.6, brow: 0.4 });
    const gl = setup();
    const c2d = setup(createCanvas2DRenderer);
    gl.renderer.draw(frame);
    c2d.renderer.draw(frame);
    const [out, reference] = [glPixels(gl.canvas), ctxPixels(c2d.canvas)];
    expect(meanAbsDiff(out, reference, [0, 0, SIZE, SIZE])).toBeLessThan(AGREE_LIMIT);
    expect(meanAbsDiff(out, reference, faceBox(1))).toBeLessThan(AGREE_LIMIT);
    expect(meanAbsDiff(out, reference, loopBox(frame.mouth.loop))).toBeLessThan(AGREE_LIMIT);
    gl.renderer.destroy();
    c2d.renderer.destroy();
  });

  it("webgl and canvas2d agree at backing 320 (scale 0.5)", () => {
    const frame = frameFor({ jawOpen: 0.5 });
    const gl = setup(createWebGL2Renderer, HALF_BACKING);
    const c2d = setup(createCanvas2DRenderer, HALF_BACKING);
    expect(gl.canvas.width).toBe(HALF_BACKING);
    gl.renderer.draw(frame);
    c2d.renderer.draw(frame);
    expect(meanAbsDiff(glPixels(gl.canvas), ctxPixels(c2d.canvas), faceBox(HALF_BACKING / SIZE))).toBeLessThan(AGREE_LIMIT);
    gl.renderer.destroy();
    c2d.renderer.destroy();
  });

  it("context loss triggers onLost", async () => {
    const { renderer, canvas } = setup();
    const lost = lostOnce(renderer);
    canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    await expect(lost).resolves.toBeUndefined();
    expect(() => renderer.draw(frameFor({}))).not.toThrow();
    renderer.destroy();
  });

  it("prevents default on context loss and re-creates GPU resources on restore", () => {
    // Headless SwiftShader Chromium never fires a real webglcontextrestored, so the events are synthetic.
    const { renderer, canvas } = setup();
    let lostCalls = 0;
    renderer.onLost(() => (lostCalls += 1));
    const lost = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(lostCalls).toBe(1);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    renderer.draw(frameFor({ jawOpen: 1 }));
    const [x, y] = at(rig.positions, FOREHEAD);
    expect(maxDiff(px(glPixels(canvas), x, y + 4), px(source, x, y + 4))).toBeLessThanOrEqual(2);
    renderer.destroy();
  });

  it("reports a successful restore through onRestored", () => {
    const { renderer, canvas } = setup();
    let restored = 0;
    renderer.onRestored(() => (restored += 1));
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(restored).toBe(0);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(restored).toBe(1);
    renderer.destroy();
  });

  it("a restore whose GPU rebuild throws calls the lost callbacks again instead of throwing", () => {
    const { renderer, canvas } = setup();
    let [lostCalls, restored] = [0, 0];
    renderer.onLost(() => (lostCalls += 1));
    renderer.onRestored(() => (restored += 1));
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    vi.spyOn(WebGL2RenderingContext.prototype, "createShader").mockReturnValue(null);
    expect(() => canvas.dispatchEvent(new Event("webglcontextrestored"))).not.toThrow();
    expect([lostCalls, restored]).toEqual([2, 0]);
    expect(() => renderer.draw(frameFor({}))).not.toThrow();
    renderer.destroy();
  });

  it("destroy releases the context", () => {
    const { renderer, canvas } = setup();
    const gl = canvas.getContext("webgl2");
    renderer.destroy();
    expect(gl?.isContextLost()).toBe(true);
  });
});
