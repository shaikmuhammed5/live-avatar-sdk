import { FACE_TRIANGLES } from "./topology-data.js";
import {
  CHIN,
  FACE_OVAL,
  INNER_LIP_MID,
  LEFT_BROW,
  LEFT_EYE,
  LIPS_INNER_LOWER,
  LIPS_INNER_UPPER,
  LIPS_OUTER_LOWER,
  LIPS_OUTER_UPPER,
  MOUTH_CORNERS,
  NOSE_BASE,
  RIGHT_BROW,
  RIGHT_EYE,
  type EyeIndices,
} from "./indices.js";

export interface RigWeights {
  readonly jaw: Float32Array;
  readonly lipLift: Float32Array;
  readonly wide: Float32Array;
  readonly round: Float32Array;
  readonly smile: Float32Array;
  readonly lidUpperR: Float32Array;
  readonly lidUpperL: Float32Array;
  readonly brow: Float32Array;
  readonly head: Float32Array;
}

export interface WeightBase {
  readonly innerLower: readonly number[];
  readonly vertexCount: number;
  /** First head-ring vertex: ringLength head-ring vertices follow, then the outer ring and the canvas border. */
  readonly ringStart: number;
  readonly ringLength: number;
}

type Pt = readonly [number, number];

const JAW_CORNER = 0.08;
const JAW_LATERAL = [1, 2.6] as const;
/** The chin only hints at the jaw drop: any more and the whole face visibly lengthens on every syllable. */
const JAW_CHIN = 0.12;
const JAW_CHIN_SPREAD = [0.6, 3.2] as const;
const UPPER_FADE = 1.2;
const WIDE_DEPTH = 1.2;
const LID_REFERENCE = 3;
const LID_MARGIN = 0.9;
const LID_SETTLE_PASSES = 4;
const CORNER_RADIUS_RATIO = 0.5;
const ROUND_RADIUS_RATIO = 1;
const SOFT_LID = 0.3;
const BROW_RADIUS_RATIO = 0.6;
const HEAD_RING_FADE = 0.5;
const LIP_CORNERS = new Set([LIPS_INNER_UPPER[0], LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1]]);

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const at = (pts: Float32Array, i: number): Pt => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
const falloff = (d: number, radius: number): number => 1 - smoothstep(0, radius, d);

function polylineY(pts: Float32Array, ids: readonly number[], x: number): number {
  const line = ids.map((i) => at(pts, i)).sort((a, b) => a[0] - b[0]);
  const first = line[0] ?? [x, 0];
  const last = line[line.length - 1] ?? first;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  const k = line.findIndex((p) => p[0] >= x);
  const [a, b] = [line[k - 1] ?? first, line[k] ?? last];
  if (b[0] === x) return b[1];
  const span = b[0] - a[0];
  return span > 0 ? a[1] + ((x - a[0]) / span) * (b[1] - a[1]) : a[1];
}

export function innerLipLineY(landmarksPx: Float32Array, x: number): number {
  return (polylineY(landmarksPx, LIPS_INNER_UPPER, x) + polylineY(landmarksPx, LIPS_INNER_LOWER, x)) / 2;
}

function channel(positions: Float32Array, count: number, fn: (i: number, p: Pt) => number): Float32Array {
  return Float32Array.from({ length: count }, (_, i) => fn(i, at(positions, i)));
}

function splitPairs(innerLower: readonly number[]): { readonly dups: Set<number>; readonly sources: Set<number> } {
  const pairs = innerLower.map((id, k) => [id, LIPS_INNER_LOWER[k] ?? id] as const).filter(([id, src]) => id !== src);
  return { dups: new Set(pairs.map(([id]) => id)), sources: new Set(pairs.map(([, src]) => src)) };
}

/** Mouth frame in half-widths: origin at the inner-corner midpoint, e along the corners, a toward the chin. */
interface MouthFrame {
  readonly ox: number;
  readonly oy: number;
  readonly ax: number;
  readonly ay: number;
  readonly half: number;
}

function mouthFrame(lm: Float32Array): MouthFrame {
  const [left, right] = [at(lm, LIPS_INNER_UPPER[0] ?? 0), at(lm, LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1] ?? 0)];
  const half = Math.max(dist(left, right) / 2, 1e-6);
  const [ox, oy] = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2];
  const [ax, ay] = [(right[0] - left[0]) / (2 * half), (right[1] - left[1]) / (2 * half)];
  const chin = at(lm, CHIN);
  const flip = Math.sign(-ay * (chin[0] - ox) + ax * (chin[1] - oy)) || 1;
  return { ox, oy, ax: ax * flip, ay: ay * flip, half };
}

const alongOf = (f: MouthFrame, [x, y]: Pt): number => Math.abs(((x - f.ox) * f.ax + (y - f.oy) * f.ay) / f.half);
const downOf = (f: MouthFrame, [x, y]: Pt): number => (-(x - f.ox) * f.ay + (y - f.oy) * f.ax) / f.half;

const BULGE_POWER = 2.5;

/** Rounded-U bulge along the lip: 1 at the centre, flat across the middle, 0 at and beyond the inner corners (|e| in half-widths). */
export function lipBulge(e: number): number {
  const a = Math.abs(e);
  return a < 1 ? 1 - a ** BULGE_POWER : 0;
}

function lowerSide(base: WeightBase): (i: number, below: number) => boolean {
  const { dups, sources } = splitPairs(base.innerLower);
  const upperSide = new Set([...sources, ...LIPS_INNER_UPPER.filter((i) => !LIP_CORNERS.has(i))]);
  return (i, below) => !upperSide.has(i) && (below >= 0 || dups.has(i));
}

/** Lower lip 1 at its centre down to its outer edge, corners JAW_CORNER, easing to JAW_CHIN at the chin; above the lip the corners sag and the effect fades. */
function jawChannel(positions: Float32Array, count: number, lm: Float32Array, base: WeightBase): Float32Array {
  const f = mouthFrame(lm);
  const isLower = lowerSide(base);
  const lipEdge = Math.max(...LIPS_OUTER_LOWER.map((i) => downOf(f, at(lm, i))));
  const chinDepth = downOf(f, at(lm, CHIN));
  return channel(positions, count, (i, p) => {
    const e = alongOf(f, p);
    const t = lipBulge(e);
    const corner = JAW_CORNER * (1 - t) * (1 - smoothstep(JAW_LATERAL[0], JAW_LATERAL[1], e));
    const a = downOf(f, p);
    if (!isLower(i, p[1] - innerLipLineY(lm, p[0]))) return corner * (1 - smoothstep(0, UPPER_FADE, -a));
    const lip = corner + t;
    const chin = JAW_CHIN * (1 - smoothstep(JAW_CHIN_SPREAD[0], JAW_CHIN_SPREAD[1], e));
    return lip + (chin - lip) * smoothstep(lipEdge, chinDepth, a);
  });
}

/** Upper-lip lift share: the bulge along the lip, fading out UPPER_FADE half-widths above it. */
function liftChannel(positions: Float32Array, count: number, lm: Float32Array, base: WeightBase): Float32Array {
  const f = mouthFrame(lm);
  const isLower = lowerSide(base);
  return channel(positions, count, (i, p) => {
    if (isLower(i, p[1] - innerLipLineY(lm, p[0]))) return 0;
    return lipBulge(alongOf(f, p)) * (1 - smoothstep(0, UPPER_FADE, -downOf(f, p)));
  });
}

/** Distance inside the face oval in px; 0 on it and outside. */
function ovalInset(lm: Float32Array, [x, y]: Pt): number {
  const oval = FACE_OVAL.map((i) => at(lm, i));
  const { inside, nearest } = oval.reduce(
    (acc, a, k) => {
      const b = oval[(k + 1) % oval.length] ?? a;
      const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (y - a[1]) * ey) / Math.max(ex * ex + ey * ey, 1e-6)));
      const crosses = a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * ex;
      return { inside: acc.inside !== crosses, nearest: Math.min(acc.nearest, Math.hypot(x - a[0] - t * ex, y - a[1] - t * ey)) };
    },
    { inside: false, nearest: Infinity },
  );
  return inside ? nearest : 0;
}

/** Holds the face outline still: 0 on the face oval and outside it, 1 from as deep inside as the mouth corners sit. */
function outlineHold(lm: Float32Array): (p: Pt) => number {
  const depth = Math.min(...MOUTH_CORNERS.map((i) => ovalInset(lm, at(lm, i))));
  return (p) => smoothstep(0, depth, ovalInset(lm, p));
}

/** Holds the nose still: 0 from its lowest point up, 1 from the top of the upper lip down. */
function noseHold(lm: Float32Array): (p: Pt) => number {
  const f = mouthFrame(lm);
  const nose = Math.max(...NOSE_BASE.map((i) => downOf(f, at(lm, i))));
  const lip = Math.min(...LIPS_OUTER_UPPER.map((i) => downOf(f, at(lm, i))));
  return (p) => smoothstep(nose, lip, downOf(f, p));
}

/** Corner slide magnitude: |e| clamped to 1 with a Gaussian falloff into the cheeks and away from the lip line, 0 at the face outline. */
function wideChannel(positions: Float32Array, count: number, lm: Float32Array, hold: (p: Pt) => number): Float32Array {
  const f = mouthFrame(lm);
  return channel(positions, count, (_, p) => {
    const e = alongOf(f, p);
    const a = downOf(f, p);
    return hold(p) * Math.min(e, 1) * Math.exp(-(Math.max(e - 1, 0) ** 2 + (a * a) / WIDE_DEPTH));
  });
}

function upperLidNeighbours(eye: EyeIndices, lm: Float32Array): Map<number, readonly number[]> {
  const lid = new Set(eye.upper);
  const contour = new Set([eye.outer, eye.inner, ...eye.upper, ...eye.lower]);
  const [a, b] = [at(lm, eye.outer), at(lm, eye.inner)];
  const aboveCorners = ([x, y]: Pt): boolean => cross(a, b, [x, y]) * Math.sign(b[0] - a[0]) < 0;
  const out = new Map<number, readonly number[]>();
  for (let t = 0; t < FACE_TRIANGLES.length; t += 3) {
    const tri = [FACE_TRIANGLES[t] ?? 0, FACE_TRIANGLES[t + 1] ?? 0, FACE_TRIANGLES[t + 2] ?? 0];
    const lidIds = tri.filter((i) => lid.has(i));
    tri
      .filter((i) => lidIds.length > 0 && !contour.has(i) && aboveCorners(at(lm, i)))
      .forEach((i) => out.set(i, [...(out.get(i) ?? []), ...lidIds]));
  }
  return out;
}

function trianglesWith(v: number): readonly (readonly number[])[] {
  const out: number[][] = [];
  for (let t = 0; t < FACE_TRIANGLES.length; t += 3) {
    const tri = [FACE_TRIANGLES[t] ?? 0, FACE_TRIANGLES[t + 1] ?? 0, FACE_TRIANGLES[t + 2] ?? 0];
    if (tri.includes(v)) out.push(tri);
  }
  return out;
}

function lidCap(v: number, lm: Float32Array, travel: number, weightOf: (i: number) => number, inEye: Set<number>): number {
  const [x, y] = at(lm, v);
  return trianglesWith(v)
    .filter((tri) => !tri.every((i) => inEye.has(i)))
    .reduce((cap, tri) => {
      const [a = v, b = v] = tri.filter((i) => i !== v);
      const [pa, pb] = [at(lm, a), at(lm, b)];
      if (pa[0] === pb[0]) return cap;
      const lineAt = (ya: number, yb: number): number => ya + ((x - pa[0]) * (yb - ya)) / (pb[0] - pa[0]);
      if (y >= lineAt(pa[1], pb[1])) return cap;
      const limit = lineAt(pa[1] + weightOf(a) * travel, pb[1] + weightOf(b) * travel);
      return Math.min(cap, Math.max(0, (LID_MARGIN * (limit - y)) / travel));
    }, 1);
}

function lidChannel(positions: Float32Array, count: number, eye: EyeIndices, lm: Float32Array): Float32Array {
  const iris = new Set(eye.iris);
  const lowerLid = [eye.outer, ...eye.lower, eye.inner];
  const travel = at(lm, eye.lower[LID_REFERENCE] ?? 0)[1] - at(lm, eye.upper[LID_REFERENCE] ?? 0)[1];
  if (!(travel > 0)) return new Float32Array(count);
  const toLowerLid = ([x, y]: Pt): number => Math.min(1, Math.max(0, (polylineY(lm, lowerLid, x) - y) / travel));
  const ring = upperLidNeighbours(eye, lm);
  const inEye = new Set([eye.outer, eye.inner, ...eye.upper, ...eye.lower]);
  const nearestLid = (i: number): number | undefined =>
    [...(ring.get(i) ?? [])].sort((m, n) => dist(at(lm, i), at(lm, m)) - dist(at(lm, i), at(lm, n)))[0];
  const weightIn = (lid: ReadonlyMap<number, number>) => (i: number): number =>
    lid.get(i) ?? SOFT_LID * (lid.get(nearestLid(i) ?? -1) ?? 0);
  const settle = (lid: ReadonlyMap<number, number>): Map<number, number> =>
    new Map([...lid].map(([i, w]) => [i, Math.min(w, lidCap(i, lm, travel, weightIn(lid), inEye))]));
  const start = new Map(eye.upper.map((i) => [i, toLowerLid(at(lm, i))]));
  const lid = Array.from({ length: LID_SETTLE_PASSES }).reduce<Map<number, number>>((acc) => settle(acc), start);
  const weightOf = weightIn(lid);
  return channel(positions, count, (i, p) => (iris.has(i) ? toLowerLid(p) : weightOf(i)));
}

/** The face and the head ring follow the head fully; the outer ring and the border never move, so the band between stretches. */
function headChannel(count: number, base: WeightBase): Float32Array {
  const end = base.ringStart + base.ringLength;
  return Float32Array.from({ length: count }, (_, i) => (i < end ? 1 : 0));
}

/** Expressions fade to HEAD_RING_FADE on the head ring and to 0 on the outer ring and the border, whatever the head weight. */
function fadeExpressions(weights: RigWeights, base: WeightBase): RigWeights {
  const ring2 = base.ringStart + base.ringLength;
  Object.values(weights).forEach((w: Float32Array) => {
    if (w === weights.head) return;
    for (let i = base.ringStart; i < base.vertexCount; i += 1) w[i] = i < ring2 ? (w[i] ?? 0) * HEAD_RING_FADE : 0;
  });
  return weights;
}

export function computeWeights(positions: Float32Array, base: WeightBase, landmarksPx: Float32Array): RigWeights {
  const count = base.vertexCount;
  const field = (fn: (i: number, p: Pt) => number): Float32Array => channel(positions, count, fn);
  const corners = MOUTH_CORNERS.map((i) => at(landmarksPx, i));
  const mouthWidth = dist(corners[0] ?? [0, 0], corners[1] ?? [0, 0]);
  const [lipTop, lipBottom] = INNER_LIP_MID.map((i) => at(landmarksPx, i));
  const centre: Pt = [((lipTop?.[0] ?? 0) + (lipBottom?.[0] ?? 0)) / 2, ((lipTop?.[1] ?? 0) + (lipBottom?.[1] ?? 0)) / 2];
  const cornerField = (p: Pt): number =>
    Math.max(...corners.map((c) => falloff(dist(p, c), CORNER_RADIUS_RATIO * mouthWidth)));
  const browRadius = BROW_RADIUS_RATIO * dist(at(landmarksPx, RIGHT_EYE.iris[0] ?? 0), at(landmarksPx, LEFT_EYE.iris[0] ?? 0));
  const browPts = [...RIGHT_BROW, ...LEFT_BROW].map((i) => at(landmarksPx, i));
  const [outline, nose] = [outlineHold(landmarksPx), noseHold(landmarksPx)];
  const hold = (p: Pt): number => outline(p) * nose(p);
  const belowNose = (w: Float32Array): Float32Array => w.map((v, i) => v * nose(at(positions, i)));
  const weights: RigWeights = {
    jaw: belowNose(jawChannel(positions, count, landmarksPx, base)),
    lipLift: belowNose(liftChannel(positions, count, landmarksPx, base)),
    wide: wideChannel(positions, count, landmarksPx, hold),
    round: field((_, p) => hold(p) * falloff(dist(p, centre), ROUND_RADIUS_RATIO * mouthWidth)),
    smile: field((_, p) => cornerField(p)),
    lidUpperR: lidChannel(positions, count, RIGHT_EYE, landmarksPx),
    lidUpperL: lidChannel(positions, count, LEFT_EYE, landmarksPx),
    brow: field((_, p) => Math.max(...browPts.map((b) => falloff(dist(p, b), browRadius)))),
    head: headChannel(count, base),
  };
  return Object.freeze(fadeExpressions(weights, base));
}
