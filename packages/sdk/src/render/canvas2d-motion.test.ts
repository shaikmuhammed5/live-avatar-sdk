import { describe, expect, it } from "vitest";
import { buildRig } from "../face/rig";
import { deformRig, headAffine } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { FACE_OVAL } from "../face/indices";
import { fixtureLandmarks } from "../testing/fixture";
import { headShift, markMoved, planMotion, solveAffine, type MotionPlan } from "./canvas2d-motion";
import type { Rig } from "../face/rig";

type Pt = readonly [number, number];

const triArea = (a: Pt, b: Pt, c: Pt): number => ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;

function inTriangle(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const [d1, d2, d3] = [triArea(p, a, b), triArea(p, b, c), triArea(p, c, a)];
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** Evenodd point-in-region over all loops: an odd number of crossings is inside. */
function inLoops(p: Pt, loops: readonly (readonly Pt[])[]): boolean {
  let inside = false;
  for (const loop of loops) {
    loop.forEach((a, k) => {
      const b = loop[(k + 1) % loop.length] ?? a;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
    });
  }
  return inside;
}

const GRID = 4;
const GRID_OFFSET: Pt = [0.61, 0.37];

/** Grid points (off-lattice so none lands on an edge) where face-triangle coverage and the evenodd outline disagree. */
function outlineMismatch(rig: Rig, plan: MotionPlan): number {
  const pt = (i: number): Pt => [rig.positions[i * 2] ?? 0, rig.positions[i * 2 + 1] ?? 0];
  const n = Math.ceil(rig.size / GRID);
  const grid = (k: number, o: number): number => o + k * GRID;
  const covered = new Uint8Array(n * n);
  plan.faceTriangle.forEach((face, t) => {
    if (face !== 1) return;
    const [a, b, c] = [0, 1, 2].map((k) => pt(rig.indices[t * 3 + k] ?? 0)) as [Pt, Pt, Pt];
    const lo = (v: number, o: number): number => Math.max(0, Math.ceil((v - o) / GRID));
    const hi = (v: number, o: number): number => Math.min(n - 1, Math.floor((v - o) / GRID));
    for (let gy = lo(Math.min(a[1], b[1], c[1]), GRID_OFFSET[1]); gy <= hi(Math.max(a[1], b[1], c[1]), GRID_OFFSET[1]); gy += 1) {
      for (let gx = lo(Math.min(a[0], b[0], c[0]), GRID_OFFSET[0]); gx <= hi(Math.max(a[0], b[0], c[0]), GRID_OFFSET[0]); gx += 1) {
        if (inTriangle([grid(gx, GRID_OFFSET[0]), grid(gy, GRID_OFFSET[1])], a, b, c)) covered[gy * n + gx] = 1;
      }
    }
  });
  const loops = plan.outline.map((loop) => loop.map(pt));
  let bad = 0;
  covered.forEach((cov, k) => {
    const p: Pt = [grid(k % n, GRID_OFFSET[0]), grid(Math.floor(k / n), GRID_OFFSET[1])];
    if ((cov === 1) !== inLoops(p, loops)) bad += 1;
  });
  return bad;
}

const SIZE = 640;
const HEAD_RING = 478 + 9;
const RING = 48;
/** Head ring to outer ring, two per ray. */
const STRETCH = 2 * RING;
/** Outer ring to the border, two per ray plus one per canvas corner. */
const BACKGROUND = 2 * RING + 4;
const THRESHOLD_SQ = 0.2 * 0.2;
const HEAD: Partial<FaceParams> = { headTilt: 0.05, headNod: 0.04, headLean: 0.6 };
const EXPRESSION: Partial<FaceParams> = { jawOpen: 0.8, mouthWide: 0.4, mouthRound: 0.3, smile: 0.5, brow: 0.5, lidCloseR: 1, lidCloseL: 0.6, lipPress: 0.3 };

describe("canvas2d motion plan", () => {
  const rig = buildRig(fixtureLandmarks(), SIZE);
  const plan = planMotion(rig);
  const triangles = rig.indices.length / 3;
  const run = (p: Partial<FaceParams>): Float32Array => deformRig(rig, { ...NEUTRAL_PARAMS, ...p }, new Float32Array(rig.vertexCount * 2));
  const xy = (a: ArrayLike<number>, i: number): readonly [number, number] => [a[i * 2] ?? NaN, a[i * 2 + 1] ?? NaN];
  const apply = (m: Float64Array, [x, y]: readonly [number, number]): readonly [number, number] => [
    (m[0] ?? 0) * x + (m[2] ?? 0) * y + (m[4] ?? 0),
    (m[1] ?? 0) * x + (m[3] ?? 0) * y + (m[5] ?? 0),
  ];
  const moved = (verts: Float32Array, head: Float64Array | null): Uint8Array => {
    const out = new Uint8Array(triangles);
    markMoved(rig, plan, verts, head, THRESHOLD_SQ, out);
    return out;
  };
  const count = (flags: Uint8Array, pick: (t: number) => boolean = () => true): number =>
    flags.reduce((n, f, t) => n + (f && pick(t) ? 1 : 0), 0);
  const isFace = (t: number): boolean => plan.faceTriangle[t] === 1;
  const pose = (p: Partial<FaceParams>): Float64Array => headAffine(rig, { ...NEUTRAL_PARAMS, ...p }, new Float64Array(6));

  it("solveAffine maps three source points onto three targets and rejects degenerate ones", () => {
    const m = new Float64Array(6);
    expect(solveAffine([0, 0, 10, 0, 0, 10], [5, 5, 5, 15, -5, 5], m)).toBe(true);
    expect(apply(m, [10, 0])).toEqual([5, 15]);
    expect(apply(m, [0, 10])).toEqual([-5, 5]);
    expect(apply(m, [0, 0])).toEqual([5, 5]);
    expect(solveAffine([0, 0, 1, 1, 2, 2], [0, 0, 1, 1, 2, 2], m)).toBe(false);
  });

  it("marks the triangles at head weight 1 as face: everything but the stretch band and the background", () => {
    expect(triangles - count(plan.faceTriangle)).toBe(STRETCH + BACKGROUND);
    for (let t = 0; t < triangles; t += 1) {
      const full = [0, 1, 2].every((k) => rig.weights.head[rig.indices[t * 3 + k] ?? 0] === 1);
      expect(plan.faceTriangle[t] === 1).toBe(full);
    }
  });

  it("outlines the fixture's face triangles with one loop: the head ring", () => {
    expect(plan.outline).toHaveLength(1);
    expect([...(plan.outline[0] ?? [])].sort((a, b) => a - b)).toEqual(Array.from({ length: RING }, (_, k) => HEAD_RING + k));
    expect(outlineMismatch(rig, plan)).toBe(0);
  });

  it("flags the stretch band (head ring to outer ring) and covers face plus band with one loop: the outer ring", () => {
    expect(count(plan.stretch)).toBe(STRETCH);
    plan.stretch.forEach((f, t) => {
      if (f === 1) expect(plan.faceTriangle[t]).toBe(0);
    });
    expect(plan.cover).toHaveLength(1);
    expect([...(plan.cover[0] ?? [])].sort((a, b) => a - b)).toEqual(Array.from({ length: RING }, (_, k) => HEAD_RING + RING + k));
  });

  it("derives face triangles, outline and bounds from any head weights (head weight 1 only above the mouth)", () => {
    const cut = rig.positions[13 * 2 + 1] ?? 0;
    const head = Float32Array.from(rig.weights.head, (w, i) => ((rig.positions[i * 2 + 1] ?? 0) < cut ? w : 0.5 * w));
    const upper: Rig = { ...rig, weights: { ...rig.weights, head } };
    const p = planMotion(upper);
    for (let t = 0; t < triangles; t += 1) {
      const full = [0, 1, 2].every((k) => head[rig.indices[t * 3 + k] ?? 0] === 1);
      expect(p.faceTriangle[t] === 1).toBe(full);
    }
    expect(count(p.faceTriangle)).toBeLessThan(count(plan.faceTriangle));
    expect(p.bounds[3]).toBeLessThan(cut);
    expect(outlineMismatch(upper, p)).toBe(0);
  });

  it("with no triangle at head weight 1, has no outline and redraws every triangle the base leaves out", () => {
    const loose: Rig = { ...rig, weights: { ...rig.weights, head: rig.weights.head.map((w) => 0.5 * w) } };
    const p = planMotion(loose);
    expect(p.outline).toEqual([]);
    expect(count(p.faceTriangle)).toBe(0);
    const out = new Uint8Array(triangles);
    const verts = deformRig(loose, { ...NEUTRAL_PARAMS, ...HEAD }, new Float32Array(rig.vertexCount * 2));
    expect(markMoved(loose, p, verts, pose(HEAD), THRESHOLD_SQ, out)).toBe(triangles - BACKGROUND);
    expect(markMoved(loose, p, run({}), pose(HEAD), THRESHOLD_SQ, out)).toBe(triangles - BACKGROUND);
  });

  it("pairs most triangles with an edge neighbour into convex quads, starting with the triangle's own corners", () => {
    let paired = 0;
    for (let t = 0; t < triangles; t += 1) {
      const u = plan.mate[t] ?? -1;
      if (u < 0) continue;
      paired += 1;
      expect(plan.mate[u]).toBe(t);
      if (u < t) continue;
      const quad = Array.from(plan.quad.subarray(t * 4, t * 4 + 4));
      const tri = Array.from(rig.indices.subarray(t * 3, t * 3 + 3));
      const mate = Array.from(rig.indices.subarray(u * 3, u * 3 + 3));
      const rotations = [0, 1, 2].map((r) => [tri[r], tri[(r + 1) % 3], tri[(r + 2) % 3]]);
      expect(rotations).toContainEqual(quad.slice(0, 3));
      expect(mate.filter((i) => tri.includes(i))).toHaveLength(2);
      expect(quad[3]).toBe(mate.find((i) => !tri.includes(i)));
      const pts = quad.map((i) => xy(rig.positions, i ?? 0));
      const turns = pts.map((a, k) => triArea(a, pts[(k + 1) % 4] ?? a, pts[(k + 2) % 4] ?? a));
      expect(turns.every((v) => v > 0) || turns.every((v) => v < 0)).toBe(true);
    }
    expect(paired).toBeGreaterThan(0.6 * triangles);
  });

  it("reports zero head shift at rest and the largest face-corner travel otherwise", () => {
    expect(headShift(plan, pose(EXPRESSION))).toBeLessThan(1e-9);
    expect(headShift(plan, pose({ headTilt: 0.05 }))).toBeGreaterThan(5);
  });

  it("marks only the stretch band at rest, and mouth-area face triangles for jaw motion", () => {
    expect(count(moved(run({}), null))).toBe(STRETCH);
    expect(count(moved(run({}), null), isFace)).toBe(0);
    const jaw = moved(run({ jawOpen: 0.5 }), null);
    expect(count(jaw, isFace)).toBeGreaterThan(20);
    expect(count(jaw, isFace)).toBeLessThan(0.4 * triangles);
  });

  it("with the head layer, a head-only frame redraws just the stretch band; the background is never redrawn", () => {
    const verts = run(HEAD);
    const flags = moved(verts, pose(HEAD));
    expect(count(flags, isFace)).toBe(0);
    expect(count(flags)).toBe(STRETCH);
    expect(count(moved(verts, null))).toBe(triangles - BACKGROUND);
  });

  it("with the head layer, head plus jaw moves the same face triangles as jaw alone", () => {
    const both = moved(run({ ...HEAD, jawOpen: 0.5 }), pose(HEAD));
    const jaw = moved(run({ jawOpen: 0.5 }), null);
    const faceDiff = Array.from(jaw).filter((f, t) => isFace(t) && f !== both[t]).length;
    expect(faceDiff).toBeLessThan(0.05 * count(jaw));
  });
});
