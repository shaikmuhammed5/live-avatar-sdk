import { FACE_TRIANGLES } from "./topology-data.js";
import { CHIN, FACE_OVAL, FOREHEAD, LEFT_EYE, LIPS_INNER_LOWER, LIPS_INNER_UPPER, MOUTH_CORNERS, RIGHT_EYE, type EyeIndices } from "./indices.js";
import { computeWeights, innerLipLineY, type RigWeights } from "./weights.js";
import { faceFrame, HEAD_POINTS, headRegion, rayToCanvas } from "./head-region.js";
import { LANDMARK_COUNT, LANDMARK_FLOATS } from "../core/landmarks-codec.js";

export type { RigWeights } from "./weights.js";

export interface Rig {
  readonly size: number;
  readonly vertexCount: number;
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint16Array;
  readonly weights: RigWeights;
  readonly innerUpper: readonly number[];
  readonly innerLower: readonly number[];
  readonly pivot: readonly [number, number];
  readonly faceScale: number;
  readonly mouthWidth: number;
}

type Pt = readonly [number, number];
type Tri = readonly [number, number, number];

/** The outer ring sits this many face widths outside the head ring, and this share of the canvas inside its edges. */
const OUTER_OFFSET = 0.12;
const OUTER_INSET = 0.005;
const MIN_RING_GAP_PX = 1;
const CORNERS = 4;
const PIVOT_DROP = 0.35;
const INSIDE_EPS = 1e-3;
const LIP_CORNERS = new Set([LIPS_INNER_UPPER[0], LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1]]);
const SPLIT_SOURCES = LIPS_INNER_LOWER.filter((i) => !LIP_CORNERS.has(i));
const UPPER_LIP = new Set(LIPS_INNER_UPPER.filter((i) => !LIP_CORNERS.has(i)));
const HEAD_START = LANDMARK_COUNT + SPLIT_SOURCES.length;
const OUTER_START = HEAD_START + HEAD_POINTS;
const BORDER_START = OUTER_START + HEAD_POINTS;
const CORNER_START = BORDER_START + HEAD_POINTS;
const VERTEX_COUNT = CORNER_START + CORNERS;

const at = (pts: Float32Array, i: number): Pt => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
const range = (start: number, count: number): readonly number[] => Array.from({ length: count }, (_, k) => start + k);
const dupOf = (source: number): number => LANDMARK_COUNT + SPLIT_SOURCES.indexOf(source);

/**
 * Head ring from the contour; along each head-ring ray from the oval centroid, an outer-ring vertex OUTER_OFFSET face widths
 * further out (kept on the canvas) and a border vertex where the ray leaves the canvas; then the four canvas corners.
 */
function placeRings(out: Float32Array, size: number, head: Float32Array): void {
  out.set(head, HEAD_START * 2);
  const f = faceFrame(out.subarray(0, LANDMARK_FLOATS));
  const c = f.centre;
  for (let k = 0; k < HEAD_POINTS; k += 1) {
    const [x, y] = at(out, HEAD_START + k);
    const r = Math.hypot(x - c[0], y - c[1]) || 1;
    const dir: Pt = [(x - c[0]) / r, (y - c[1]) / r];
    const ro = Math.max(Math.min(r + OUTER_OFFSET * f.width, rayToCanvas(c, dir, size, OUTER_INSET * size)), r + MIN_RING_GAP_PX);
    out.set([c[0] + dir[0] * ro, c[1] + dir[1] * ro], (OUTER_START + k) * 2);
    out.set(onEdge([c[0] + dir[0] * rayToCanvas(c, dir, size, 0), c[1] + dir[1] * rayToCanvas(c, dir, size, 0)], size), (BORDER_START + k) * 2);
  }
  out.set([0, 0, size, 0, size, size, 0, size], CORNER_START * 2);
}

/** Snaps the coordinate nearest a canvas edge onto it, and clamps the other onto the canvas. */
function onEdge([x, y]: Pt, size: number): Pt {
  const clamp = (v: number): number => Math.min(size, Math.max(0, v));
  const [dx, dy] = [Math.min(x, size - x), Math.min(y, size - y)];
  if (dx <= dy) return [x < size / 2 ? 0 : size, clamp(y)];
  return [clamp(x), y < size / 2 ? 0 : size];
}

function buildPositions(landmarks: Float32Array, size: number, head: Float32Array | undefined): Float32Array {
  const out = new Float32Array(VERTEX_COUNT * 2);
  landmarks.forEach((v, k) => (out[k] = v * size));
  SPLIT_SOURCES.forEach((src) => out.set(at(out, src), dupOf(src) * 2));
  placeRings(out, size, head ?? headRegion(null, size, out.slice(0, LANDMARK_FLOATS)));
  return out;
}

function eyeContour(eye: EyeIndices): readonly number[] {
  return [eye.outer, ...eye.upper, eye.inner, ...[...eye.lower].reverse()];
}

function splitLip(tri: Tri, pos: Float32Array): Tri {
  if (!tri.some((i) => SPLIT_SOURCES.includes(i)) || tri.some((i) => UPPER_LIP.has(i))) return tri;
  const pts = tri.map((i) => at(pos, i));
  const cx = pts.reduce((s, p) => s + p[0], 0) / 3;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 3;
  if (cy <= innerLipLineY(pos, cx)) return tri;
  const swap = (i: number): number => (SPLIT_SOURCES.includes(i) ? dupOf(i) : i);
  return [swap(tri[0]), swap(tri[1]), swap(tri[2])];
}

function baseTriangles(): readonly Tri[] {
  return Array.from({ length: FACE_TRIANGLES.length / 3 }, (_, t): Tri => [
    FACE_TRIANGLES[t * 3] ?? 0,
    FACE_TRIANGLES[t * 3 + 1] ?? 0,
    FACE_TRIANGLES[t * 3 + 2] ?? 0,
  ]);
}

const inEye = (tri: Tri, eye: EyeIndices): boolean => tri.every((i) => eyeContour(eye).includes(i));

function faceTriangles(pos: Float32Array): readonly Tri[] {
  return baseTriangles()
    .filter((tri) => !inEye(tri, RIGHT_EYE) && !inEye(tri, LEFT_EYE))
    .map((tri) => splitLip(tri, pos));
}

function strictlyInside(tri: Tri, p: Pt, pos: Float32Array): boolean {
  const [a, b, c] = tri.map((i) => at(pos, i)) as [Pt, Pt, Pt];
  const area = cross(a, b, c);
  if (area === 0) return false;
  return [cross(a, b, p), cross(b, c, p), cross(c, a, p)].every((s) => s / area > INSIDE_EPS);
}

function eyeTriangles(eye: EyeIndices, pos: Float32Array): readonly Tri[] {
  return eye.iris.reduce<readonly Tri[]>((tris, id) => {
    const k = tris.findIndex((t) => strictlyInside(t, at(pos, id), pos));
    if (k < 0) return tris;
    const [a, b, c] = tris[k] ?? [0, 0, 0];
    return [...tris.slice(0, k), [a, b, id], [b, c, id], [c, a, id], ...tris.slice(k + 1)];
  }, baseTriangles().filter((tri) => inEye(tri, eye)));
}

/**
 * Per wedge between head-ring rays k and k + 1: a quad from the head ring to the outer ring, then from the outer ring to the
 * border, fanned from the outer-ring vertex through the canvas corner when one falls inside the wedge.
 */
function wedges(pos: Float32Array): readonly Tri[] {
  const c = faceFrame(pos.subarray(0, LANDMARK_FLOATS)).centre;
  const angle = (i: number): number => Math.atan2(at(pos, i)[1] - c[1], at(pos, i)[0] - c[0]);
  const ahead = (from: number, to: number): number => (((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return Array.from({ length: HEAD_POINTS }).flatMap((_, k): Tri[] => {
    const next = (k + 1) % HEAD_POINTS;
    const [h0, h1, o0, o1, b0, b1] = [HEAD_START + k, HEAD_START + next, OUTER_START + k, OUTER_START + next, BORDER_START + k, BORDER_START + next];
    const span = ahead(angle(o0), angle(o1));
    const corner = range(CORNER_START, CORNERS).find((q) => ahead(angle(o0), angle(q)) > 0 && ahead(angle(o0), angle(q)) < span);
    const rim: Tri[] = corner === undefined ? [[o0, b0, b1]] : [[o0, b0, corner], [o0, corner, b1]];
    return [[h0, h1, o1], [h0, o1, o0], ...rim, [o0, b1, o1]].map((t) => wind(t as Tri, pos));
  });
}

/** Same winding as the face mesh (negative cross product in image coordinates). */
const wind = (tri: Tri, pos: Float32Array): Tri => (cross(at(pos, tri[0]), at(pos, tri[1]), at(pos, tri[2])) > 0 ? [tri[0], tri[2], tri[1]] : tri);

/** Zips an inner loop to an outer loop in angle order about the oval centroid: one triangle per vertex of either loop. */
function zip(innerIds: readonly number[], outerIds: readonly number[], pos: Float32Array): readonly Tri[] {
  const c = faceFrame(pos.subarray(0, LANDMARK_FLOATS)).centre;
  const angle = (i: number): number => Math.atan2(at(pos, i)[1] - c[1], at(pos, i)[0] - c[0]);
  const byAngle = (ids: readonly number[]): readonly number[] => [...ids].sort((a, b) => angle(a) - angle(b));
  const [inner, outer] = [byAngle(innerIds), byAngle(outerIds)];
  const [n, m] = [inner.length, outer.length];
  const turn = (ids: readonly number[], k: number): number => angle(ids[k % ids.length] ?? 0) + 2 * Math.PI * Math.floor(k / ids.length);
  const tris: Tri[] = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    const [a, b] = [inner[i % n] ?? 0, outer[j % m] ?? 0];
    if (j >= m || (i < n && turn(inner, i + 1) <= turn(outer, j + 1))) {
      tris.push(wind([a, inner[(i + 1) % n] ?? 0, b], pos));
      i += 1;
    } else {
      tris.push(wind([a, outer[(j + 1) % m] ?? 0, b], pos));
      j += 1;
    }
  }
  return tris;
}

/**
 * Builds the rig at size px. `head` is the head contour (HEAD_POINTS points, image px, star-shaped about the face oval
 * centroid, as from headRegion); without it the opaque-image fallback is used. Only the face and head ring follow the head.
 */
export function buildRig(landmarks: Float32Array, size: number, head?: Float32Array): Rig {
  if (landmarks.length !== LANDMARK_FLOATS) throw new RangeError(`landmarks must hold ${LANDMARK_FLOATS} floats`);
  if (!(size > 0) || !Number.isFinite(size)) throw new RangeError("size must be a positive number");
  if (head && head.length !== HEAD_POINTS * 2) throw new RangeError(`head contour must hold ${HEAD_POINTS * 2} floats`);
  const positions = buildPositions(landmarks, size, head);
  // Wedges (stretch band and background) first, so a renderer drawing in index order paints the head over a folded band.
  const wedgeTris = wedges(positions);
  const faceTris = [...faceTriangles(positions), ...eyeTriangles(RIGHT_EYE, positions), ...eyeTriangles(LEFT_EYE, positions)];
  const tris = [...wedgeTris, ...faceTris, ...zip(FACE_OVAL, range(HEAD_START, HEAD_POINTS), positions)];
  const innerLower = LIPS_INNER_LOWER.map((i) => (LIP_CORNERS.has(i) ? i : dupOf(i)));
  const landmarksPx = positions.slice(0, LANDMARK_FLOATS);
  const [chin, top] = [at(positions, CHIN), at(positions, FOREHEAD)];
  const [left, right] = MOUTH_CORNERS.map((i) => at(positions, i));
  return Object.freeze({
    size,
    vertexCount: VERTEX_COUNT,
    positions,
    uvs: positions.map((v) => v / size),
    indices: Uint16Array.from(tris.flat()),
    weights: computeWeights(positions, { innerLower, vertexCount: VERTEX_COUNT, ringStart: HEAD_START, ringLength: HEAD_POINTS }, landmarksPx),
    innerUpper: Object.freeze([...LIPS_INNER_UPPER]),
    innerLower: Object.freeze(innerLower),
    pivot: Object.freeze([chin[0], chin[1] + PIVOT_DROP * dist(chin, top)] as const),
    faceScale: dist(at(positions, RIGHT_EYE.iris[0] ?? 0), at(positions, LEFT_EYE.iris[0] ?? 0)),
    mouthWidth: dist(left ?? [0, 0], right ?? [0, 0]),
  });
}
