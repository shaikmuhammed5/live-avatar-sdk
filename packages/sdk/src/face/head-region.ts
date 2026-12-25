import { CHIN, FACE_OVAL, FOREHEAD } from "./indices.js";

/** Vertices on the head contour. */
export const HEAD_POINTS = 48;

type Pt = readonly [number, number];

/** The head stops this far below the chin, in face heights (forehead to chin) along the face down axis. */
const CUT = 0.15;
/** Lateral reach from the face centre, in face widths: the head above the chin, the neck below it. */
const LATERAL = 0.9;
const NECK = 0.35;
/** Opaque fallback: half-width in face widths, and top above the chin in face heights. */
const FALLBACK_HALF_WIDTH = 0.675;
const FALLBACK_TOP = 1.7;
/** Fallback lower half: reaches this many times the centre-to-cut distance, so it is still wide at the cut. */
const FALLBACK_DROP = 1.5;
/** Alpha above this is solid head: the contour starts from the outermost solid pixel on each ray. */
const SOLID = 127;
/** Fainter pixels down to this alpha join the head where they continue outward from solid ones, so soft hair edges, their
 * matting fringe and loose strands move with it while faint leftovers further out in the cut-out stay put. */
const FRINGE = 24;
/** A clear gap up to this wide (px) does not end the fringe: loose strands sit a few pixels off the hair. */
const FRINGE_GAP_PX = 8;
const PAD_PX = 6;
/** The contour keeps at least this gap (px, and share of face width) outside the face oval. */
const OVAL_GAP_PX = 3;
const OVAL_GAP = 0.03;
/** Share of the canvas the contour keeps from its edges. */
const EDGE_INSET = 0.01;
const STEP_PX = 0.75;

interface Frame {
  readonly centre: Pt;
  readonly chin: Pt;
  readonly height: number;
  readonly down: Pt;
  readonly side: Pt;
  readonly width: number;
}

const at = (pts: Float32Array, i: number): Pt => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];

/** Face oval centroid, chin, face height and axes, and face width across the side axis. */
export function faceFrame(landmarksPx: Float32Array): Frame {
  const oval = FACE_OVAL.map((i) => at(landmarksPx, i));
  const centre: Pt = [oval.reduce((s, p) => s + p[0], 0) / oval.length, oval.reduce((s, p) => s + p[1], 0) / oval.length];
  const [chin, top] = [at(landmarksPx, CHIN), at(landmarksPx, FOREHEAD)];
  const height = Math.max(Math.hypot(chin[0] - top[0], chin[1] - top[1]), 1e-6);
  const down: Pt = [(chin[0] - top[0]) / height, (chin[1] - top[1]) / height];
  const side: Pt = [-down[1], down[0]];
  const across = oval.map((p) => dot(sub(p, centre), side));
  return { centre, chin, height, down, side, width: Math.max(...across) - Math.min(...across) };
}

/** Above the cut line, and within the head (above the chin) or neck (below it) lateral reach. */
function inBounds(f: Frame, p: Pt): boolean {
  const depth = dot(sub(p, f.chin), f.down) / f.height;
  return depth <= CUT && Math.abs(dot(sub(p, f.centre), f.side)) <= (depth > 0 ? NECK : LATERAL) * f.width;
}

/** Egg around the face: an upper half-ellipse up to FALLBACK_TOP face heights above the chin, a wider-reaching lower half. */
function inFallback(f: Frame, p: Pt): boolean {
  const q = sub(p, f.centre);
  const along = dot(q, f.down);
  const toChin = dot(sub(f.chin, f.centre), f.down);
  const reach = along < 0 ? FALLBACK_TOP * f.height - toChin : FALLBACK_DROP * (toChin + CUT * f.height);
  return (dot(q, f.side) / (FALLBACK_HALF_WIDTH * f.width)) ** 2 + (along / reach) ** 2 <= 1;
}

/** Distance from c along unit dir to the far edge of the polygon (0 when the ray misses it). */
function rayToPolygon(c: Pt, dir: Pt, poly: readonly Pt[]): number {
  let best = 0;
  poly.forEach((a, k) => {
    const b = poly[(k + 1) % poly.length] ?? a;
    const e = sub(b, a);
    const det = dir[0] * -e[1] + e[0] * dir[1];
    if (Math.abs(det) < 1e-9) return;
    const w = sub(a, c);
    const t = (w[0] * -e[1] + e[0] * w[1]) / det;
    const s = (dir[0] * w[1] - dir[1] * w[0]) / det;
    if (t > 0 && s >= 0 && s <= 1) best = Math.max(best, t);
  });
  return best;
}

/** Distance from c along unit dir to the canvas edge inset by m. */
export function rayToCanvas(c: Pt, dir: Pt, size: number, m: number): number {
  const axis = (k: 0 | 1): number => (dir[k] > 1e-9 ? (size - m - c[k]) / dir[k] : dir[k] < -1e-9 ? (m - c[k]) / dir[k] : Infinity);
  return Math.max(0, Math.min(axis(0), axis(1)));
}

/** Outermost distance along the ray where the pixel is foreground and within bounds. */
function outermost(f: Frame, dir: Pt, limit: number, fg: (p: Pt) => boolean): number {
  let best = 0;
  for (let r = 0; r <= limit; r += STEP_PX) {
    const p: Pt = [f.centre[0] + dir[0] * r, f.centre[1] + dir[1] * r];
    if (inBounds(f, p) && fg(p)) best = r;
  }
  return best;
}

/** Distance reached by walking outward from `from` over soft pixels within bounds, until a clear gap wider than FRINGE_GAP_PX. */
function throughFringe(f: Frame, dir: Pt, from: number, limit: number, soft: (p: Pt) => boolean): number {
  let best = from;
  for (let r = from + STEP_PX; r <= limit && r - best <= FRINGE_GAP_PX; r += STEP_PX) {
    const p: Pt = [f.centre[0] + dir[0] * r, f.centre[1] + dir[1] * r];
    if (inBounds(f, p) && soft(p)) best = r;
  }
  return best;
}

const circular = (r: readonly number[], k: number): number => r[(k + r.length) % r.length] ?? 0;

/** Median of 3, then a [1, 2, 1] average, around the loop. */
function smooth(r: readonly number[]): readonly number[] {
  const med = r.map((_, k) => [circular(r, k - 1), circular(r, k), circular(r, k + 1)].sort((a, b) => a - b)[1] ?? 0);
  return med.map((_, k) => (circular(med, k - 1) + 2 * circular(med, k) + circular(med, k + 1)) / 4);
}

/**
 * Head (face plus hair) contour in image px: HEAD_POINTS points, star-shaped about the face oval centroid, clockwise on
 * screen from straight right. With an alpha mask (size x size, 0..255) it follows the outermost solid pixel per ray plus
 * the soft fringe that continues outward from it, within the head bounds (CUT below the chin, LATERAL face widths across,
 * NECK below the chin), padded by PAD_PX but never past the bounds or the canvas inset. With no mask (opaque image) it is
 * the fallback egg cut at the same line. It always encloses the face oval and stays on the canvas.
 */
export function headRegion(alpha: Uint8Array | null, size: number, landmarksPx: Float32Array): Float32Array {
  if (alpha && alpha.length !== size * size) throw new RangeError(`alpha must hold ${size * size} bytes`);
  const f = faceFrame(landmarksPx);
  const oval = FACE_OVAL.map((i) => at(landmarksPx, i));
  const alphaAt = ([x, y]: Pt): number =>
    alpha && x >= 0 && y >= 0 && x < size && y < size ? (alpha[Math.floor(y) * size + Math.floor(x)] ?? 0) : 0;
  const fg = alpha ? (p: Pt): boolean => alphaAt(p) > SOLID : (p: Pt): boolean => inFallback(f, p);
  const soft = (p: Pt): boolean => alphaAt(p) > FRINGE;
  const dirs = Array.from({ length: HEAD_POINTS }, (_, k): Pt => [Math.cos((2 * Math.PI * k) / HEAD_POINTS), Math.sin((2 * Math.PI * k) / HEAD_POINTS)]);
  const floor = dirs.map((d) => rayToPolygon(f.centre, d, oval) + Math.max(OVAL_GAP_PX, OVAL_GAP * f.width));
  const cap = dirs.map((d) => rayToCanvas(f.centre, d, size, EDGE_INSET * size));
  const reach = dirs.map((d, k) => outermost(f, d, cap[k] ?? 0, () => true));
  const edge = dirs.map((d, k) => throughFringe(f, d, outermost(f, d, cap[k] ?? 0, fg), cap[k] ?? 0, soft));
  const raw = edge.map((r, k) => Math.max(r + PAD_PX, floor[k] ?? 0));
  const radii = smooth(raw).map((r, k) => Math.max(Math.min(r, reach[k] ?? 0), floor[k] ?? 0));
  const out = new Float32Array(HEAD_POINTS * 2);
  dirs.forEach((d, k) => out.set([f.centre[0] + d[0] * (radii[k] ?? 0), f.centre[1] + d[1] * (radii[k] ?? 0)], k * 2));
  return out;
}
