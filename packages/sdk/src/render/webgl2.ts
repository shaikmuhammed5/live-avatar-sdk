import { AvatarError } from "../core/errors.js";
import type { AvatarBundle } from "../core/bundle.js";
import type { Rig } from "../face/rig.js";
import type { EyeOverlay } from "./eyes.js";
import type { Frame, MouthInterior, MouthRim, Renderer, Rgb, SoftShape } from "./types.js";
import { SHAPE_MODE_CAVITY, SHAPE_MODE_SOFT, SHAPE_MODE_SOLID } from "./shaders.js";
import { fillRimTriangles } from "./rim-mesh.js";
import { createGpu, deleteGpu, layoutFor, type Gl, type Gpu, type Layout, type Loc } from "./webgl2-resources.js";

const MAX_BACKING_PX = 768;
const MIN_EXTENT_PX = 1e-3;
const DEGENERATE_DET = 1e-12;
const RIM_MIN_PX = 1.5;
const CAVITY_CENTRE_SHADE = 0.45;
const CONTEXT_ATTRIBUTES: WebGLContextAttributes = {
  premultipliedAlpha: true,
  alpha: true,
  stencil: true,
  antialias: true,
  preserveDrawingBuffer: false,
};

/** Count slots: 0/1 eye loops, 2 mouth loop, 3 rim triangle vertices. */
const SLOT_LOOP = 2;
const SLOT_RIM = 3;

interface Scene {
  readonly canvas: HTMLCanvasElement;
  readonly gl: Gl;
  readonly bundle: AvatarBundle;
  readonly rig: Rig;
  readonly layout: Layout;
  readonly modelSize: number;
  scale: number;
  gpu: Gpu | null;
  readonly scratch: Float32Array;
  readonly counts: Int32Array;
  readonly box: Float64Array;
}

const quantize = (v: number): number => Math.round(v * 255) / 255;
const uniformRgb = (gl: Gl, loc: Loc, rgb: Rgb, k: number): void =>
  gl.uniform3f(loc, quantize(rgb[0] * k), quantize(rgb[1] * k), quantize(rgb[2] * k));

/** Writes pos + uv per loop vertex; uv = (T^-1(pos) - (dx, dy)) / size, exact because T is affine. */
function fillEye(s: Scene, slot: number, eye: EyeOverlay): void {
  s.counts[slot] = 0;
  if (!eye.visible) return;
  const t = eye.transform;
  const a = t[0];
  const b = t[1];
  const c = t[2];
  const d = t[3];
  const e = t[4];
  const f = t[5];
  const det = a * d - b * c;
  if (Math.abs(det) < DEGENERATE_DET) return;
  const { scratch: out, modelSize } = s;
  const n = Math.min(eye.loop.length / 2, s.layout.eyeVerts);
  const base = slot * s.layout.eyeVerts * 4;
  for (let k = 0; k < n; k += 1) {
    const x = eye.loop[k * 2] ?? 0;
    const y = eye.loop[k * 2 + 1] ?? 0;
    const px = x - e;
    const py = y - f;
    out[base + k * 4] = x;
    out[base + k * 4 + 1] = y;
    out[base + k * 4 + 2] = ((d * px - c * py) / det - eye.dx) / modelSize;
    out[base + k * 4 + 3] = ((a * py - b * px) / det - eye.dy) / modelSize;
  }
  s.counts[slot] = n;
}

function fillLoop(s: Scene, loop: Float32Array): void {
  const { scratch: out, box, layout } = s;
  const n = Math.min(loop.length / 2, layout.loopVerts);
  box.fill(Infinity, 0, 2);
  box.fill(-Infinity, 2, 4);
  for (let k = 0; k < n; k += 1) {
    const x = loop[k * 2] ?? 0;
    const y = loop[k * 2 + 1] ?? 0;
    out[layout.mouthFloat + k * 2] = x;
    out[layout.mouthFloat + k * 2 + 1] = y;
    box[0] = Math.min(box[0] ?? 0, x);
    box[1] = Math.min(box[1] ?? 0, y);
    box[2] = Math.max(box[2] ?? 0, x);
    box[3] = Math.max(box[3] ?? 0, y);
  }
  s.counts[SLOT_LOOP] = n;
}

function fillShapes(s: Scene, frame: Frame): void {
  fillEye(s, 0, frame.eyes[0]);
  fillEye(s, 1, frame.eyes[1]);
  fillLoop(s, frame.mouth.loop);
  const { rim, loop } = frame.mouth;
  const hw = Math.max(RIM_MIN_PX / s.scale, rim.width) / 2;
  const rimBase = s.layout.mouthFloat + s.layout.loopVerts * 2;
  s.counts[SLOT_RIM] = rim.alpha > 0 ? fillRimTriangles(loop, hw, s.scratch, rimBase, s.layout.rimVerts) : 0;
}

function drawTextured(s: Scene, g: Gpu, verts: Float32Array): void {
  const { gl, canvas } = s;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.disable(gl.BLEND);
  gl.disable(gl.STENCIL_TEST);
  gl.colorMask(true, true, true, true);
  gl.stencilMask(0xff);
  gl.clearColor(0, 0, 0, 0);
  gl.clearStencil(0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  gl.useProgram(g.tex.program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, g.texture);
  // Backstop under the mesh (which covers the canvas until a stretch band folds): a pixel the mesh misses shows the rest image, not a hole.
  gl.bindVertexArray(g.quadVao);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.meshBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts, 0, Math.min(verts.length, s.rig.vertexCount * 2));
  gl.bindVertexArray(g.meshVao);
  gl.drawElements(gl.TRIANGLES, g.indexCount, gl.UNSIGNED_SHORT, 0);
}

/** Even-odd fill of a (possibly non-convex) loop into the stencil; leaves the test set to "inside". */
function stencilFan(gl: Gl, first: number, count: number): void {
  gl.colorMask(false, false, false, false);
  gl.stencilFunc(gl.ALWAYS, 0, 0xff);
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
  gl.drawArrays(gl.TRIANGLE_FAN, first, count);
  gl.colorMask(true, true, true, true);
  gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
}

function drawEyes(s: Scene, g: Gpu): void {
  const { gl } = s;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.STENCIL_TEST);
  gl.bindVertexArray(g.eyeVao);
  for (let slot = 0; slot < 2; slot += 1) {
    const count = s.counts[slot] ?? 0;
    if (count < 3) continue;
    const first = slot * s.layout.eyeVerts;
    stencilFan(gl, first, count);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO);
    gl.drawArrays(gl.TRIANGLE_FAN, first, count);
  }
}

/** Redraws the loop fan (stencil-limited) with one soft ellipse layer, blended over what is there. */
function drawSoft(s: Scene, g: Gpu, shape: SoftShape | null, count: number): void {
  if (!shape || !(shape.alpha > 0) || !(shape.rx > 0) || !(shape.ry > 0)) return;
  const { gl } = s;
  const { loc } = g.shape;
  gl.uniform1i(loc.u_mode ?? null, SHAPE_MODE_SOFT);
  uniformRgb(gl, loc.u_colorA ?? null, shape.inner, 1);
  uniformRgb(gl, loc.u_colorB ?? null, shape.outer, 1);
  gl.uniform1f(loc.u_alpha ?? null, Math.min(1, shape.alpha));
  gl.uniform4f(loc.u_geom ?? null, shape.cx, shape.cy, shape.rx, shape.ry);
  gl.uniform3f(loc.u_basis ?? null, Math.cos(shape.angle), Math.sin(shape.angle), shape.core);
  gl.drawArrays(gl.TRIANGLE_FAN, 0, count);
}

function drawMouth(s: Scene, g: Gpu, mouth: MouthInterior): void {
  const { gl, box } = s;
  const count = s.counts[SLOT_LOOP] ?? 0;
  if (!mouth.visible || count < 3) return;
  const { loc } = g.shape;
  const minHalf = MIN_EXTENT_PX / s.scale;
  const x0 = box[0] ?? 0;
  const y0 = box[1] ?? 0;
  const x1 = box[2] ?? 0;
  const y1 = box[3] ?? 0;
  gl.useProgram(g.shape.program);
  gl.bindVertexArray(g.mouthVao);
  stencilFan(gl, 0, count);
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  gl.uniform1i(loc.u_mode ?? null, SHAPE_MODE_CAVITY);
  gl.uniform1f(loc.u_alpha ?? null, 1);
  uniformRgb(gl, loc.u_colorA ?? null, mouth.cavity, CAVITY_CENTRE_SHADE);
  uniformRgb(gl, loc.u_colorB ?? null, mouth.cavity, 1);
  gl.uniform4f(loc.u_geom ?? null, (x0 + x1) / 2, (y0 + y1) / 2, Math.max((x1 - x0) / 2, minHalf), Math.max((y1 - y0) / 2, minHalf));
  gl.drawArrays(gl.TRIANGLE_FAN, 0, count);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  drawSoft(s, g, mouth.tongue, count);
  drawSoft(s, g, mouth.lowerTeeth, count);
  drawSoft(s, g, mouth.upperTeeth, count);
  drawSoft(s, g, mouth.lipShadow, count);
  drawRim(s, g, mouth.rim);
}

/** Rim triangles overlap at joins, so a fresh stencil lets each pixel blend once, like a canvas stroke. */
function drawRim(s: Scene, g: Gpu, rim: MouthRim): void {
  const verts = s.counts[SLOT_RIM] ?? 0;
  if (verts === 0) return;
  const { gl } = s;
  const { loc } = g.shape;
  gl.stencilMask(0xff);
  gl.clear(gl.STENCIL_BUFFER_BIT);
  gl.stencilFunc(gl.EQUAL, 0, 0xff);
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
  gl.uniform1i(loc.u_mode ?? null, SHAPE_MODE_SOLID);
  uniformRgb(gl, loc.u_colorA ?? null, rim.rgb, 1);
  gl.uniform1f(loc.u_alpha ?? null, Math.min(1, rim.alpha));
  gl.drawArrays(gl.TRIANGLES, s.layout.loopVerts, verts);
}

/** Equivalent of canvas "destination-in" at the given alpha: scales every premultiplied channel. */
function applyOpacity(s: Scene, g: Gpu, opacity: number): void {
  if (!(opacity < 1)) return;
  const { gl } = s;
  gl.disable(gl.STENCIL_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ZERO, gl.CONSTANT_ALPHA);
  gl.blendColor(0, 0, 0, Math.max(0, opacity));
  gl.useProgram(g.tex.program);
  gl.bindVertexArray(g.quadVao);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function drawFrame(s: Scene, g: Gpu, frame: Frame): void {
  const { gl } = s;
  drawTextured(s, g, frame.vertices);
  fillShapes(s, frame);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.shapeBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.scratch);
  drawEyes(s, g);
  drawMouth(s, g, frame.mouth);
  applyOpacity(s, g, frame.opacity);
  gl.bindVertexArray(null);
}

function createScene(canvas: HTMLCanvasElement, bundle: AvatarBundle, rig: Rig): Scene {
  const gl = canvas.getContext("webgl2", CONTEXT_ATTRIBUTES);
  if (!gl) throw new AvatarError("NO_RENDERER", "WebGL2 context is unavailable");
  if (!gl.getContextAttributes()?.stencil) throw new AvatarError("NO_RENDERER", "WebGL2 stencil buffer is unavailable");
  const layout = layoutFor(rig);
  const modelSize = bundle.manifest.size;
  return {
    canvas,
    gl,
    bundle,
    rig,
    layout,
    modelSize,
    scale: canvas.width / modelSize,
    gpu: createGpu(gl, bundle, rig, layout),
    scratch: new Float32Array(layout.floats),
    counts: new Int32Array(SLOT_RIM + 1),
    box: new Float64Array(4),
  };
}

export function canCreateWebGL2(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function resizeScene(scene: Scene, px: number): void {
  const { canvas } = scene;
  const backing = Math.max(1, Math.min(MAX_BACKING_PX, Math.round(px * (globalThis.devicePixelRatio || 1))));
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  if (canvas.width !== backing || canvas.height !== backing) [canvas.width, canvas.height] = [backing, backing];
  scene.scale = backing / scene.modelSize;
}

export function createWebGL2Renderer(): Renderer {
  let scene: Scene | null = null;
  const lostCallbacks: (() => void)[] = [];
  const restoredCallbacks: (() => void)[] = [];
  const onContextLost = (event: Event): void => {
    event.preventDefault();
    if (scene) scene.gpu = null;
    lostCallbacks.forEach((cb) => cb());
  };
  const onContextRestored = (): void => {
    if (!scene) return;
    try {
      scene.gpu = createGpu(scene.gl, scene.bundle, scene.rig, scene.layout);
    } catch {
      // A failed rebuild leaves the context unusable, so report it as lost again.
      lostCallbacks.forEach((cb) => cb());
      return;
    }
    restoredCallbacks.forEach((cb) => cb());
  };
  const release = ({ canvas, gl, gpu }: Scene): void => {
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
    if (gpu && !gl.isContextLost()) deleteGpu(gl, gpu);
  };
  return {
    kind: "webgl",
    init(canvas, bundle, rig) {
      if (scene) release(scene);
      scene = createScene(canvas, bundle, rig);
      canvas.addEventListener("webglcontextlost", onContextLost);
      canvas.addEventListener("webglcontextrestored", onContextRestored);
      resizeScene(scene, canvas.clientWidth || canvas.width);
    },
    draw(frame: Frame) {
      if (!scene?.gpu || scene.gl.isContextLost()) return;
      drawFrame(scene, scene.gpu, frame);
    },
    resize(px) {
      if (scene) resizeScene(scene, px);
    },
    destroy() {
      if (!scene) return;
      release(scene);
      scene.gl.getExtension("WEBGL_lose_context")?.loseContext();
      scene = null;
    },
    onLost(cb) {
      lostCallbacks.push(cb);
    },
    onRestored(cb) {
      restoredCallbacks.push(cb);
    },
  };
}
