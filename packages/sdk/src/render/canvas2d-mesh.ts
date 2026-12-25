import type { Rig } from "../face/rig.js";
import { buildLayers, type Layers } from "./canvas2d-cache.js";
import { headShift, markMoved, solveAffine, type MotionPlan } from "./canvas2d-motion.js";
import type { Frame } from "./types.js";

const MOVE_THRESHOLD_PX = 0.2;
const SEAM_EXPAND_PX = 0.8;
const MIN_MITER_DENOM = 0.08;
const DEGENERATE_AREA = 1e-6;
const DRAWN_WITH_MATE = 2;
const IDENTITY = Float64Array.of(1, 0, 0, 1, 0, 0);

/** The parts of a Canvas 2D scene the mesh pass reads; `layers` and `moved` are its per-scene caches. */
export interface MeshScene {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly image: ImageBitmap;
  readonly rig: Rig;
  readonly plan: MotionPlan;
  readonly modelSize: number;
  readonly scale: number;
  layers: Layers | null;
  readonly moved: Uint8Array;
}

const pt = new Float64Array(8);
const src = new Float64Array(8);
const normal = new Float64Array(8);
const pad = new Float64Array(8);
const xf = new Float64Array(6);
const inv = new Float64Array(6);

/** Loads n corners (canvas px into pt, image px into src) and returns twice the signed area of the first three. */
function loadCorners(s: MeshScene, verts: Float32Array, ids: ArrayLike<number>, at: number, n: number): number {
  const { rig, scale, image } = s;
  for (let k = 0; k < n; k += 1) {
    const i = ids[at + k] ?? 0;
    pt[k * 2] = (verts[i * 2] ?? 0) * scale;
    pt[k * 2 + 1] = (verts[i * 2 + 1] ?? 0) * scale;
    src[k * 2] = (rig.uvs[i * 2] ?? 0) * image.width;
    src[k * 2 + 1] = (rig.uvs[i * 2 + 1] ?? 0) * image.height;
  }
  const [ax, ay] = [pt[0] ?? 0, pt[1] ?? 0];
  return ((pt[2] ?? 0) - ax) * ((pt[5] ?? 0) - ay) - ((pt[4] ?? 0) - ax) * ((pt[3] ?? 0) - ay);
}

/** Pushes each corner of the n-gon in pt out along its edge normals (miter) by d canvas px, into pad. */
function expandPolygon(n: number, sign: number, d: number): void {
  for (let e = 0; e < n; e += 1) {
    const m = (e + 1) % n;
    const dx = (pt[m * 2] ?? 0) - (pt[e * 2] ?? 0);
    const dy = (pt[m * 2 + 1] ?? 0) - (pt[e * 2 + 1] ?? 0);
    const len = Math.hypot(dx, dy) || 1;
    normal[e * 2] = (sign * dy) / len;
    normal[e * 2 + 1] = (-sign * dx) / len;
  }
  for (let i = 0; i < n; i += 1) {
    const p = (i + n - 1) % n;
    const [ax, ay, bx, by] = [normal[p * 2] ?? 0, normal[p * 2 + 1] ?? 0, normal[i * 2] ?? 0, normal[i * 2 + 1] ?? 0];
    const k = d / Math.max(1 + ax * bx + ay * by, MIN_MITER_DENOM);
    pad[i * 2] = (pt[i * 2] ?? 0) + k * (ax + bx);
    pad[i * 2 + 1] = (pt[i * 2 + 1] ?? 0) + k * (ay + by);
  }
}

/** One transform per piece: the padded canvas-px corners go back to image px and are filled with the image pattern. */
function fillPiece(ctx: CanvasRenderingContext2D, n: number, sign: number): void {
  expandPolygon(n, sign, SEAM_EXPAND_PX);
  ctx.setTransform(xf[0] ?? 1, xf[1] ?? 0, xf[2] ?? 0, xf[3] ?? 1, xf[4] ?? 0, xf[5] ?? 0);
  ctx.beginPath();
  for (let k = 0; k < n; k += 1) {
    const [x, y] = [pad[k * 2] ?? 0, pad[k * 2 + 1] ?? 0];
    const u = (inv[0] ?? 1) * x + (inv[2] ?? 0) * y + (inv[4] ?? 0);
    const v = (inv[1] ?? 0) * x + (inv[3] ?? 1) * y + (inv[5] ?? 0);
    if (k === 0) ctx.moveTo(u, v);
    else ctx.lineTo(u, v);
  }
  ctx.fill();
}

function solvePiece(area: number): boolean {
  return Math.abs(area) >= DEGENERATE_AREA && solveAffine(src, pt, xf) && solveAffine(pt, src, inv);
}

function drawTriangle(s: MeshScene, verts: Float32Array, t: number): void {
  const area = loadCorners(s, verts, s.rig.indices, t * 3, 3);
  if (solvePiece(area)) fillPiece(s.ctx, 3, Math.sign(area));
}

const cross = (o: number, a: number, b: number): number =>
  ((pt[a * 2] ?? 0) - (pt[o * 2] ?? 0)) * ((pt[b * 2 + 1] ?? 0) - (pt[o * 2 + 1] ?? 0)) -
  ((pt[b * 2] ?? 0) - (pt[o * 2] ?? 0)) * ((pt[a * 2 + 1] ?? 0) - (pt[o * 2 + 1] ?? 0));

/** Draws t and its mate as one quad under t's affine when the mate's far corner lands within the move threshold and the quad stays convex. */
function drawQuad(s: MeshScene, verts: Float32Array, t: number): boolean {
  const area = loadCorners(s, verts, s.plan.quad, t * 4, 4);
  if (!solvePiece(area)) return false;
  const [u, v] = [src[6] ?? 0, src[7] ?? 0];
  const dx = (xf[0] ?? 1) * u + (xf[2] ?? 0) * v + (xf[4] ?? 0) - (pt[6] ?? 0);
  const dy = (xf[1] ?? 0) * u + (xf[3] ?? 1) * v + (xf[5] ?? 0) - (pt[7] ?? 0);
  if (dx * dx + dy * dy > MOVE_THRESHOLD_PX * MOVE_THRESHOLD_PX) return false;
  const sign = Math.sign(area);
  if (!(cross(1, 2, 3) * sign > 0 && cross(2, 3, 0) * sign > 0 && cross(3, 0, 1) * sign > 0)) return false;
  fillPiece(s.ctx, 4, sign);
  return true;
}

/** The head pose to draw the head layer with: null (rest) when there is no outline, no pose, or the pose is within the move threshold. */
function headPose(s: MeshScene, head: Float64Array | undefined): Float64Array | null {
  if (s.plan.outline.length === 0 || !head) return null;
  return headShift(s.plan, head) * s.scale > MOVE_THRESHOLD_PX ? head : null;
}

/** Draws the face inside its outline under the pose (rest when null). */
function drawHead(s: MeshScene, layers: Layers, pose: Float64Array | null): void {
  const { ctx, scale } = s;
  if (s.plan.outline.length === 0) return;
  const m = pose ?? IDENTITY;
  ctx.save();
  ctx.setTransform(scale * (m[0] ?? 1), scale * (m[1] ?? 0), scale * (m[2] ?? 0), scale * (m[3] ?? 1), scale * (m[4] ?? 0), scale * (m[5] ?? 0));
  ctx.clip(layers.outline, "evenodd");
  ctx.drawImage(s.image, 0, 0, s.modelSize, s.modelSize);
  ctx.restore();
}

/** Draws the flagged triangles of one class (stretch band or not), paired into quads where both halves are flagged and of that class. */
function drawFlagged(s: MeshScene, verts: Float32Array, stretch: number): void {
  const { moved, plan } = s;
  for (let t = 0; t < moved.length; t += 1) {
    if (moved[t] !== 1 || plan.stretch[t] !== stretch) continue;
    const mate = plan.mate[t] ?? -1;
    if (mate > t && moved[mate] === 1 && plan.stretch[mate] === stretch && drawQuad(s, verts, t)) moved[mate] = DRAWN_WITH_MATE;
    else drawTriangle(s, verts, t);
  }
}

/**
 * The base (rest portrait, moving region erased), the stretch band, the head layer over it (so a band folded under a
 * large head move stays hidden), then the face triangles that moved against the head layer (paired into quads where
 * they move as one). Background triangles never move against the base, so they are never drawn.
 */
export function drawMesh(s: MeshScene, frame: Frame): void {
  const { ctx, plan } = s;
  const verts = frame.vertices;
  const layers = (s.layers ??= buildLayers(ctx, s.image, s.rig, plan));
  const threshold = (MOVE_THRESHOLD_PX * MOVE_THRESHOLD_PX) / (s.scale * s.scale);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layers.base, 0, 0);
  const head = headPose(s, frame.head);
  const count = markMoved(s.rig, plan, verts, head, threshold, s.moved);
  ctx.fillStyle = layers.pattern;
  if (count > 0) drawFlagged(s, verts, 1);
  drawHead(s, layers, head);
  if (count > 0) drawFlagged(s, verts, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
