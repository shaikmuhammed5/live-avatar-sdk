import { AvatarError } from "../core/errors.js";
import type { Rig } from "../face/rig.js";
import type { MotionPlan } from "./canvas2d-motion.js";
import { createSurface, releaseSurface, surfaceContext, type Surface } from "./surface.js";

/** The base keeps this many backing px of the rest portrait inside the moving region, under the stretch band's edge. */
const BASE_UNDERLAP_PX = 1.5;

/**
 * Static per-scene, per-size layers: the head outline (evenodd, rest px), the texture pattern, and the base: the rest
 * portrait at backing size with the moving region (head and stretch band, inset by BASE_UNDERLAP_PX) erased, so no
 * rest-pose head shows under a moved one.
 */
export interface Layers {
  readonly outline: Path2D;
  readonly pattern: CanvasPattern;
  readonly base: Surface;
}

/** Loops in rest px, each vertex moved toward its loop's centroid by inset rest px. */
function loopsPath(rig: Rig, loops: readonly (readonly number[])[], inset = 0): Path2D {
  const path = new Path2D();
  for (const loop of loops) {
    const pts = loop.map((id): readonly [number, number] => [rig.positions[id * 2] ?? 0, rig.positions[id * 2 + 1] ?? 0]);
    const [cx, cy] = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
    pts.forEach(([x, y], k) => {
      const len = Math.hypot(cx - x, cy - y) || 1;
      const [px, py] = [x + ((cx - x) / len) * inset, y + ((cy - y) / len) * inset];
      if (k === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    });
    path.closePath();
  }
  return path;
}

function basePortrait(image: ImageBitmap, rig: Rig, plan: MotionPlan, width: number, height: number): Surface {
  const base = createSurface(width, height);
  const ctx = base && surfaceContext(base);
  if (!base || !ctx) throw new AvatarError("NO_RENDERER", "Canvas 2D layers are unavailable");
  const scale = width / rig.size;
  ctx.drawImage(image, 0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalCompositeOperation = "destination-out";
  ctx.fill(loopsPath(rig, plan.cover, BASE_UNDERLAP_PX / scale), "evenodd");
  return base;
}

export function buildLayers(ctx: CanvasRenderingContext2D, image: ImageBitmap, rig: Rig, plan: MotionPlan): Layers {
  const pattern = ctx.createPattern(image, "no-repeat");
  if (!pattern) throw new AvatarError("NO_RENDERER", "Canvas 2D layers are unavailable");
  return { outline: loopsPath(rig, plan.outline), pattern, base: basePortrait(image, rig, plan, ctx.canvas.width, ctx.canvas.height) };
}

/** Frees the base surface's pixels. */
export function releaseLayers(layers: Layers | null): void {
  if (layers) releaseSurface(layers.base);
}
