import { AvatarError } from "../core/errors.js";
import type { AvatarBundle } from "../core/bundle.js";
import type { Rig } from "../face/rig.js";
import type { EyeOverlay } from "./eyes.js";
import { drawMesh, type MeshScene } from "./canvas2d-mesh.js";
import { releaseLayers } from "./canvas2d-cache.js";
import { planMotion } from "./canvas2d-motion.js";
import type { Frame, MouthInterior, MouthRim, Renderer, Rgb, SoftShape } from "./types.js";

const MAX_BACKING_PX = 768;
const MIN_EXTENT_PX = 1e-3;
const CAVITY_CENTRE_SHADE = 0.45;
const SOFT_LAYERS = 4;
const RIM_MIN_PX = 1.5;
const SOFT_KEY = 7;

type Ctx = CanvasRenderingContext2D;

interface Scene extends MeshScene {
  scale: number;
  readonly cavityRgb: Float64Array;
  cavityGradient: CanvasGradient | null;
  readonly softKeys: Float64Array;
  readonly softGradients: (CanvasGradient | null)[];
}

const css = (rgb: Rgb, k = 1): string =>
  `rgb(${Math.round(rgb[0] * k * 255)}, ${Math.round(rgb[1] * k * 255)}, ${Math.round(rgb[2] * k * 255)})`;
const sameRgb = (cache: Float64Array, rgb: Rgb): boolean => cache[0] === rgb[0] && cache[1] === rgb[1] && cache[2] === rgb[2];

function tracePolygon(ctx: Ctx, loop: Float32Array, scale: number): void {
  ctx.beginPath();
  for (let i = 0; i < loop.length; i += 2) {
    const x = (loop[i] ?? 0) * scale;
    const y = (loop[i + 1] ?? 0) * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawEyes(s: Scene, eyes: readonly [EyeOverlay, EyeOverlay]): void {
  const { ctx, scale, modelSize } = s;
  for (const eye of eyes) {
    if (!eye.visible) continue;
    const [a, b, c, d, e, f] = eye.transform;
    ctx.save();
    tracePolygon(ctx, eye.loop, scale);
    ctx.clip();
    ctx.setTransform(scale * a, scale * b, scale * c, scale * d, scale * e, scale * f);
    ctx.translate(eye.dx, eye.dy);
    ctx.drawImage(s.image, 0, 0, modelSize, modelSize);
    ctx.restore();
  }
}

function cavityGradient(s: Scene, cavity: Rgb): CanvasGradient {
  if (s.cavityGradient && sameRgb(s.cavityRgb, cavity)) return s.cavityGradient;
  const gradient = s.ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, css(cavity, CAVITY_CENTRE_SHADE));
  gradient.addColorStop(1, css(cavity));
  s.cavityRgb.set(cavity);
  s.cavityGradient = gradient;
  return gradient;
}

function drawCavity(s: Scene, mouth: MouthInterior): void {
  const { ctx, scale } = s;
  const loop = mouth.loop;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < loop.length; i += 2) {
    const x = (loop[i] ?? 0) * scale;
    const y = (loop[i + 1] ?? 0) * scale;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const hw = Math.max((maxX - minX) / 2, MIN_EXTENT_PX);
  const hh = Math.max((maxY - minY) / 2, MIN_EXTENT_PX);
  ctx.setTransform(hw, 0, 0, hh, minX + hw, minY + hh);
  ctx.fillStyle = cavityGradient(s, mouth.cavity);
  ctx.fillRect(-1, -1, 2, 2);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Gradients depend only on colours and core, so they are cached per layer and alpha goes through globalAlpha. */
function softGradient(s: Scene, slot: number, shape: SoftShape): CanvasGradient {
  const { softKeys: keys } = s;
  const base = slot * SOFT_KEY;
  const [a, b] = [shape.inner, shape.outer];
  const cached = s.softGradients[slot];
  const same =
    keys[base] === a[0] && keys[base + 1] === a[1] && keys[base + 2] === a[2] &&
    keys[base + 3] === b[0] && keys[base + 4] === b[1] && keys[base + 5] === b[2] && keys[base + 6] === shape.core;
  if (cached && same) return cached;
  const gradient = s.ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, css(a));
  gradient.addColorStop(shape.core, css(b));
  gradient.addColorStop(1, `rgba(${Math.round(b[0] * 255)}, ${Math.round(b[1] * 255)}, ${Math.round(b[2] * 255)}, 0)`);
  keys.set([a[0], a[1], a[2], b[0], b[1], b[2], shape.core], base);
  s.softGradients[slot] = gradient;
  return gradient;
}

function drawSoft(s: Scene, slot: number, shape: SoftShape | null): void {
  if (!shape || !(shape.alpha > 0) || !(shape.rx > 0) || !(shape.ry > 0)) return;
  const { ctx, scale } = s;
  const cos = Math.cos(shape.angle) * scale;
  const sin = Math.sin(shape.angle) * scale;
  ctx.setTransform(shape.rx * cos, shape.rx * sin, -shape.ry * sin, shape.ry * cos, shape.cx * scale, shape.cy * scale);
  ctx.globalAlpha = Math.min(1, shape.alpha);
  ctx.fillStyle = softGradient(s, slot, shape);
  ctx.fillRect(-1, -1, 2, 2);
}

function drawMouth(s: Scene, mouth: MouthInterior): void {
  if (!mouth.visible) return;
  const { ctx } = s;
  ctx.save();
  tracePolygon(ctx, mouth.loop, s.scale);
  ctx.clip();
  drawCavity(s, mouth);
  drawSoft(s, 0, mouth.tongue);
  drawSoft(s, 1, mouth.lowerTeeth);
  drawSoft(s, 2, mouth.upperTeeth);
  drawSoft(s, 3, mouth.lipShadow);
  ctx.restore();
  drawRim(s, mouth.loop, mouth.rim);
}

function drawRim(s: Scene, loop: Float32Array, rim: MouthRim): void {
  if (!(rim.alpha > 0)) return;
  const { ctx, scale } = s;
  ctx.save();
  tracePolygon(ctx, loop, scale);
  ctx.globalAlpha = Math.min(1, rim.alpha);
  ctx.strokeStyle = css(rim.rgb);
  ctx.lineWidth = Math.max(RIM_MIN_PX, rim.width * scale);
  ctx.lineJoin = "bevel";
  ctx.stroke();
  ctx.restore();
}

function applyOpacity(ctx: Ctx, opacity: number, size: number): void {
  if (opacity >= 1) return;
  ctx.globalCompositeOperation = "destination-in";
  ctx.globalAlpha = Math.max(0, opacity);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
}

function createScene(canvas: HTMLCanvasElement, bundle: AvatarBundle, rig: Rig): Scene {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new AvatarError("NO_RENDERER", "Canvas 2D context is unavailable");
  const modelSize = bundle.manifest.size;
  const scale = canvas.width / modelSize;
  return {
    canvas,
    ctx,
    image: bundle.image,
    rig,
    plan: planMotion(rig),
    modelSize,
    scale,
    layers: null,
    moved: new Uint8Array(rig.indices.length / 3),
    cavityRgb: new Float64Array(3).fill(Number.NaN),
    cavityGradient: null,
    softKeys: new Float64Array(SOFT_LAYERS * SOFT_KEY).fill(Number.NaN),
    softGradients: Array.from({ length: SOFT_LAYERS }, () => null),
  };
}

function dropLayers(scene: Scene | null): void {
  if (!scene) return;
  releaseLayers(scene.layers);
  scene.layers = null;
}

export function createCanvas2DRenderer(): Renderer {
  let scene: Scene | null = null;
  const onRestored = (): void => dropLayers(scene);
  const resize = (px: number): void => {
    if (!scene) return;
    const { canvas } = scene;
    const backing = Math.max(1, Math.min(MAX_BACKING_PX, Math.round(px * (globalThis.devicePixelRatio || 1))));
    canvas.style.width = `${px}px`;
    canvas.style.height = `${px}px`;
    if (canvas.width !== backing || canvas.height !== backing) {
      [canvas.width, canvas.height] = [backing, backing];
      dropLayers(scene);
    }
    scene.scale = backing / scene.modelSize;
  };
  return {
    kind: "canvas2d",
    init(canvas, bundle, rig) {
      scene = createScene(canvas, bundle, rig);
      canvas.addEventListener("contextrestored", onRestored);
      resize(canvas.clientWidth || canvas.width);
    },
    draw(frame: Frame) {
      if (!scene) return;
      const { ctx, canvas } = scene;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawMesh(scene, frame);
      drawEyes(scene, frame.eyes);
      drawMouth(scene, frame.mouth);
      applyOpacity(ctx, frame.opacity, canvas.width);
    },
    resize,
    destroy() {
      if (!scene) return;
      scene.ctx.clearRect(0, 0, scene.canvas.width, scene.canvas.height);
      scene.canvas.removeEventListener("contextrestored", onRestored);
      dropLayers(scene);
      scene = null;
    },
    onLost() {
      // Canvas 2D contexts are never lost; nothing to register.
    },
    onRestored() {
      // Never lost, so never restored.
    },
  };
}
