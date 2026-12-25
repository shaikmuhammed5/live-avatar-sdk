import type { Rig } from "../face/rig.js";

const DEGENERATE_AREA = 1e-6;

/** Per-avatar data for drawing the face as one head-affine layer and redrawing only triangles that move against it. */
export interface MotionPlan {
  /** 1 where every vertex has head weight 1, so the triangle rides the head layer; 0 where any vertex follows the head partly or not at all. */
  readonly faceTriangle: Uint8Array;
  /** Boundary loops (vertex ids) of the face triangles, for an evenodd clip; empty when no triangle follows the head fully. */
  readonly outline: readonly (readonly number[])[];
  /** 1 where the triangle is not face but some vertex follows the head: the stretch band, redrawn every frame. */
  readonly stretch: Uint8Array;
  /** Boundary loops of face and stretch triangles together: the region the base leaves out. */
  readonly cover: readonly (readonly number[])[];
  /** Edge neighbour each triangle may be drawn with as one quad, or -1. */
  readonly mate: Int32Array;
  /** For the lower triangle t of a pair, quad corners at t * 4: t's own corners in cyclic order, then the mate's far corner. */
  readonly quad: Int32Array;
  /** Face bounds in rest px: x0, y0, x1, y1. */
  readonly bounds: readonly [number, number, number, number];
}

/** Writes the affine (canvas setTransform order) that maps the three src points onto the three dst points. */
export function solveAffine(src: ArrayLike<number>, dst: ArrayLike<number>, out: Float64Array): boolean {
  const [sx0, sy0] = [src[0] ?? 0, src[1] ?? 0];
  const [u1x, u1y, u2x, u2y] = [(src[2] ?? 0) - sx0, (src[3] ?? 0) - sy0, (src[4] ?? 0) - sx0, (src[5] ?? 0) - sy0];
  const det = u1x * u2y - u2x * u1y;
  if (Math.abs(det) < DEGENERATE_AREA) return false;
  const [d0x, d0y] = [dst[0] ?? 0, dst[1] ?? 0];
  const [v1x, v1y, v2x, v2y] = [(dst[2] ?? 0) - d0x, (dst[3] ?? 0) - d0y, (dst[4] ?? 0) - d0x, (dst[5] ?? 0) - d0y];
  const a = (v1x * u2y - v2x * u1y) / det;
  const c = (v2x * u1x - v1x * u2x) / det;
  const b = (v1y * u2y - v2y * u1y) / det;
  const d = (v2y * u1x - v1y * u2x) / det;
  out[0] = a;
  out[1] = b;
  out[2] = c;
  out[3] = d;
  out[4] = d0x - a * sx0 - c * sy0;
  out[5] = d0y - b * sx0 - d * sy0;
  return true;
}

/** Maps each vertex to the first vertex at the same rest position, so split-lip duplicates share edges. */
function restTwins(rig: Rig): Int32Array {
  const first = new Map<string, number>();
  return Int32Array.from({ length: rig.vertexCount }, (_, i) => {
    const key = `${rig.positions[i * 2]},${rig.positions[i * 2 + 1]}`;
    if (!first.has(key)) first.set(key, i);
    return first.get(key) ?? i;
  });
}

function boundaryEdges(rig: Rig, faceTriangle: Uint8Array): readonly (readonly [number, number])[] {
  const twin = restTwins(rig);
  const seen = new Map<string, readonly [number, number] | null>();
  faceTriangle.forEach((face, t) => {
    if (face !== 1) return;
    for (let k = 0; k < 3; k += 1) {
      const a = twin[rig.indices[t * 3 + k] ?? 0] ?? 0;
      const b = twin[rig.indices[t * 3 + ((k + 1) % 3)] ?? 0] ?? 0;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (a !== b) seen.set(key, seen.has(key) ? null : [a, b]);
    }
  });
  return [...seen.values()].filter((e): e is readonly [number, number] => e !== null);
}

/** Chains boundary edges into closed walks; every boundary vertex has even degree, so each walk returns to its start. */
function boundaryLoops(rig: Rig, faceTriangle: Uint8Array): readonly (readonly number[])[] {
  const edges = boundaryEdges(rig, faceTriangle);
  const at = new Map<number, number[]>();
  edges.forEach(([a, b], e) => [a, b].forEach((v) => at.set(v, [...(at.get(v) ?? []), e])));
  const used = new Uint8Array(edges.length);
  const loops: (readonly number[])[] = [];
  edges.forEach(([start, next], e) => {
    if (used[e]) return;
    used[e] = 1;
    const loop = [start];
    let cur = next;
    while (cur !== start) {
      loop.push(cur);
      const step = (at.get(cur) ?? []).find((k) => !used[k]);
      if (step === undefined) break;
      used[step] = 1;
      const [a, b] = edges[step] ?? [cur, cur];
      cur = a === cur ? b : a;
    }
    loops.push(Object.freeze(loop));
  });
  return Object.freeze(loops);
}

function convexAtRest(rig: Rig, ids: readonly number[]): boolean {
  const p = rig.positions;
  const turn = (k: number): number => {
    const [o, a, b] = [ids[k] ?? 0, ids[(k + 1) % 4] ?? 0, ids[(k + 2) % 4] ?? 0];
    return ((p[a * 2] ?? 0) - (p[o * 2] ?? 0)) * ((p[b * 2 + 1] ?? 0) - (p[o * 2 + 1] ?? 0)) - ((p[b * 2] ?? 0) - (p[o * 2] ?? 0)) * ((p[a * 2 + 1] ?? 0) - (p[o * 2 + 1] ?? 0));
  };
  const turns = [0, 1, 2, 3].map(turn);
  return turns.every((v) => v > 0) || turns.every((v) => v < 0);
}

/** Quad corners for t joined to u across their shared edge: t rotated so the shared edge closes it, then u's far corner. */
function quadOf(rig: Rig, t: number, u: number): readonly number[] | null {
  const tri = [0, 1, 2].map((k) => rig.indices[t * 3 + k] ?? 0);
  const other = [0, 1, 2].map((k) => rig.indices[u * 3 + k] ?? 0);
  const far = other.filter((i) => !tri.includes(i));
  if (far.length !== 1) return null;
  const r = [0, 1, 2].find((k) => !other.includes(tri[(k + 1) % 3] ?? -1)) ?? 0;
  const ids = [tri[r] ?? 0, tri[(r + 1) % 3] ?? 0, tri[(r + 2) % 3] ?? 0, far[0] ?? 0];
  return convexAtRest(rig, ids) ? ids : null;
}

/** Greedy matching of edge-adjacent triangles (by vertex id, so split-lip neighbours never pair across the mouth). */
function pairTriangles(rig: Rig): { readonly mate: Int32Array; readonly quad: Int32Array } {
  const count = rig.indices.length / 3;
  const byEdge = new Map<number, number[]>();
  const edgeKey = (a: number, b: number): number => Math.min(a, b) * 65536 + Math.max(a, b);
  for (let t = 0; t < count; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const key = edgeKey(rig.indices[t * 3 + k] ?? 0, rig.indices[t * 3 + ((k + 1) % 3)] ?? 0);
      byEdge.set(key, [...(byEdge.get(key) ?? []), t]);
    }
  }
  const mate = new Int32Array(count).fill(-1);
  const quad = new Int32Array(count * 4).fill(-1);
  for (let t = 0; t < count; t += 1) {
    for (let k = 0; k < 3 && (mate[t] ?? 0) < 0; k += 1) {
      const key = edgeKey(rig.indices[t * 3 + k] ?? 0, rig.indices[t * 3 + ((k + 1) % 3)] ?? 0);
      const u = (byEdge.get(key) ?? []).find((n) => n > t && (mate[n] ?? 0) < 0);
      const ids = u === undefined ? null : quadOf(rig, t, u);
      if (u === undefined || !ids) continue;
      [mate[t], mate[u]] = [u, t];
      quad.set(ids, t * 4);
    }
  }
  return { mate, quad };
}

export function planMotion(rig: Rig): MotionPlan {
  const head = rig.weights.head;
  const faceTriangle = Uint8Array.from({ length: rig.indices.length / 3 }, (_, t) =>
    [0, 1, 2].every((k) => head[rig.indices[t * 3 + k] ?? 0] === 1) ? 1 : 0,
  );
  const ids = Array.from(rig.indices).filter((_, k) => faceTriangle[Math.floor(k / 3)] === 1);
  const xs = ids.map((i) => rig.positions[i * 2] ?? 0);
  const ys = ids.map((i) => rig.positions[i * 2 + 1] ?? 0);
  const bounds = ids.length > 0 ? ([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const) : ([0, 0, 0, 0] as const);
  const outline = boundaryLoops(rig, faceTriangle);
  const moving = Uint8Array.from({ length: faceTriangle.length }, (_, t) => ([0, 1, 2].some((k) => (head[rig.indices[t * 3 + k] ?? 0] ?? 0) > 0) ? 1 : 0));
  const stretch = moving.map((m, t) => (m === 1 && faceTriangle[t] !== 1 ? 1 : 0));
  const cover = boundaryLoops(rig, moving);
  return Object.freeze({ faceTriangle, outline, stretch, cover, ...pairTriangles(rig), bounds: Object.freeze(bounds) });
}

/** Largest travel of the face bounds' corners under the affine, in rest px; an affine moves a box most at a corner. */
export function headShift(plan: MotionPlan, m: Float64Array): number {
  const [x0, y0, x1, y1] = plan.bounds;
  let max = 0;
  for (const x of [x0, x1]) {
    for (const y of [y0, y1]) {
      const dx = (m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0) - x;
      const dy = (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0) - y;
      max = Math.max(max, Math.hypot(dx, dy));
    }
  }
  return max;
}

function deviationSq(rest: Float32Array, verts: Float32Array, i: number, m: Float64Array | null): number {
  const x = rest[i * 2] ?? 0;
  const y = rest[i * 2 + 1] ?? 0;
  const rx = m ? (m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0) : x;
  const ry = m ? (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0) : y;
  const dx = (verts[i * 2] ?? 0) - rx;
  const dy = (verts[i * 2 + 1] ?? 0) - ry;
  return dx * dx + dy * dy;
}

/**
 * Flags the triangles to draw and returns their count: every stretch triangle (the base leaves its region out), and any
 * other whose vertex sits more than sqrt(thresholdSq) rest px from what is drawn beneath it: the head layer (rest moved
 * by `head`, or rest when null) for a face triangle, the rest-pose base for a background one.
 */
export function markMoved(rig: Rig, plan: MotionPlan, verts: Float32Array, head: Float64Array | null, thresholdSq: number, out: Uint8Array): number {
  const { indices, positions } = rig;
  let count = 0;
  for (let t = 0; t < out.length; t += 1) {
    const under = plan.faceTriangle[t] === 1 ? head : null;
    const shift = plan.stretch[t] === 1 ? Infinity : Math.max(
      deviationSq(positions, verts, indices[t * 3] ?? 0, under),
      deviationSq(positions, verts, indices[t * 3 + 1] ?? 0, under),
      deviationSq(positions, verts, indices[t * 3 + 2] ?? 0, under),
    );
    out[t] = shift > thresholdSq ? 1 : 0;
    count += out[t] ?? 0;
  }
  return count;
}
