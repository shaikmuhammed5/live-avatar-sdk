import { describe, expect, it } from "vitest";
import { buildRig } from "./rig";
import { CORNER_PULL_IN, JAW_DROP, ROUND_PULL, UPPER_LIP_LIFT, WIDE_PUSH, deformRig, headAffine } from "./deform";
import { NEUTRAL_PARAMS, type FaceParams } from "./params";
import { VISEME_TARGETS } from "../visemes/targets";
import { fixtureLandmarks } from "../testing/fixture";
import { flippedTriangles, isSimplePolygon, triangleList, type Tri } from "../testing/geometry";
import { LEFT_EYE, LIPS_INNER_LOWER, LIPS_INNER_UPPER, RIGHT_BROW, RIGHT_EYE } from "./indices";

const SIZE = 640;
const DUP_14 = 478 + 4;
const HEAD = 487;
const OUTER = HEAD + 48;
const TILT_4_DEG = (4 * Math.PI) / 180;
const SUBPIXEL_AREA = 0.5;

describe("deformRig", () => {
  const rig = buildRig(fixtureLandmarks(), SIZE);
  const tris = triangleList(rig.indices);
  const x = (p: Float32Array, i: number): number => p[i * 2] ?? NaN;
  const y = (p: Float32Array, i: number): number => p[i * 2 + 1] ?? NaN;
  const run = (p: Partial<FaceParams>): Float32Array =>
    deformRig(rig, { ...NEUTRAL_PARAMS, ...p }, new Float32Array(rig.vertexCount * 2));

  it("headAffine maps rest onto the head-only deform for every head-weight-1 vertex, identity at rest", () => {
    const p: FaceParams = { ...NEUTRAL_PARAMS, headTilt: 0.06, headNod: -0.05, headLean: 0.7 };
    const m = headAffine(rig, p, new Float64Array(6));
    const verts = run(p);
    let worst = 0;
    for (let i = 0; i < rig.vertexCount; i += 1) {
      if (rig.weights.head[i] !== 1) continue;
      const [rx, ry] = [x(rig.positions, i), y(rig.positions, i)];
      const hx = (m[0] ?? 0) * rx + (m[2] ?? 0) * ry + (m[4] ?? 0);
      const hy = (m[1] ?? 0) * rx + (m[3] ?? 0) * ry + (m[5] ?? 0);
      worst = Math.max(worst, Math.hypot(hx - x(verts, i), hy - y(verts, i)));
    }
    expect(worst).toBeLessThan(1e-3);
    expect(Array.from(headAffine(rig, NEUTRAL_PARAMS, new Float64Array(6)))).toEqual([1, 0, -0, 1, 0, 0]);
  });

  it("leaves positions unchanged with neutral params", () => {
    expect(run({})).toEqual(rig.positions);
  });

  it("freezes the neutral params", () => {
    expect(Object.isFrozen(NEUTRAL_PARAMS)).toBe(true);
    expect(NEUTRAL_PARAMS.jawOpen).toBe(0);
    expect(NEUTRAL_PARAMS.gazeX).toBe(0);
  });

  it("drops the lower lip centre by 0.28 x mouth width and lets the chin follow by only 12% of that", () => {
    expect(JAW_DROP).toBe(0.28);
    const out = run({ jawOpen: 1 });
    expect(Math.abs(y(out, DUP_14) - y(rig.positions, 14) - JAW_DROP * rig.mouthWidth)).toBeLessThan(1);
    expect(Math.abs(y(out, 152) - y(rig.positions, 152) - 0.12 * JAW_DROP * rig.mouthWidth)).toBeLessThan(1);
    expect(x(out, 152)).toBeCloseTo(x(rig.positions, 152), 3);
  });

  it("lifts the upper lip centre by 25% of the jaw drop and keeps it on its column", () => {
    expect(UPPER_LIP_LIFT).toBe(0.25);
    const out = run({ jawOpen: 1 });
    const lift = y(rig.positions, 13) - y(out, 13);
    expect(lift).toBeGreaterThan(0.8 * UPPER_LIP_LIFT * JAW_DROP * rig.mouthWidth);
    expect(lift).toBeLessThanOrEqual(UPPER_LIP_LIFT * JAW_DROP * rig.mouthWidth + 1e-3);
    expect(x(out, 13)).toBeCloseTo(x(rig.positions, 13), 3);
    expect(y(out, 1)).toBe(y(rig.positions, 1));
  });

  it("pulls the inner mouth corners in as the jaw opens", () => {
    const [left, right] = [LIPS_INNER_UPPER[0] ?? 0, LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1] ?? 0];
    const width = (p: Float32Array): number => x(p, right) - x(p, left);
    const pulled = width(rig.positions) - width(run({ jawOpen: 1 }));
    expect(pulled).toBeGreaterThan(CORNER_PULL_IN * rig.mouthWidth);
    expect(pulled).toBeLessThan(4 * CORNER_PULL_IN * rig.mouthWidth);
  });

  it("opens the lip gap with the jaw", () => {
    const out = run({ jawOpen: 1 });
    expect(y(out, DUP_14) - y(out, 13)).toBeGreaterThan(0.4 * rig.mouthWidth);
  });

  it("keeps the inner lip loop a simple polygon at every jawOpen from 0 to 1", () => {
    const loopAt = (p: Partial<FaceParams>): Float32Array => {
      const out = run(p);
      const ids = [...rig.innerUpper, ...[...rig.innerLower].reverse()];
      return Float32Array.from(ids.flatMap((i) => [x(out, i), y(out, i)]));
    };
    for (let step = 0; step <= 10; step += 1) {
      const jawOpen = step / 10;
      expect(isSimplePolygon(loopAt({ jawOpen })), `jawOpen ${jawOpen}`).toBe(true);
      expect(isSimplePolygon(loopAt({ jawOpen, mouthWide: 0.6 })), `wide, jawOpen ${jawOpen}`).toBe(true);
      expect(isSimplePolygon(loopAt({ jawOpen, mouthRound: 1 })), `round, jawOpen ${jawOpen}`).toBe(true);
    }
  });

  it("opens an oval: the lip gap grows smoothly from the corners to the centre", () => {
    const out = run({ jawOpen: 1 });
    const gaps = rig.innerUpper.map((u, k) => y(out, rig.innerLower[k] ?? u) - y(out, u));
    const half = gaps.slice(0, 6);
    half.slice(1).forEach((g, k) => expect(g).toBeGreaterThan(half[k] ?? Infinity));
    const steps = half.slice(1).map((g, k) => g - (half[k] ?? 0));
    expect(Math.max(...steps.slice(2))).toBeLessThan(steps[0] ?? 0);
    expect((gaps[1] ?? 0) / (gaps[5] ?? 1)).toBeGreaterThan(0.25);
  });

  it("opens the jaw without flipping anything but the lip-gap triangles", () => {
    const upper = new Set(LIPS_INNER_UPPER.slice(1, -1));
    const originals = new Set(LIPS_INNER_LOWER.slice(1, -1));
    const isGap = (t: Tri): boolean => t.some((i) => upper.has(i)) && t.some((i) => originals.has(i));
    expect(flippedTriangles(rig.positions, run({ jawOpen: 1 }), tris.filter((t) => !isGap(t)))).toEqual([]);
  });

  it("keeps the lips closed under lipPress even with the jaw open", () => {
    const out = run({ jawOpen: 1, lipPress: 1 });
    expect(Math.abs(y(out, DUP_14) - y(out, 13))).toBeLessThan(1);
    expect(y(out, 152)).toBeGreaterThan(y(rig.positions, 152));
  });

  it("closes the right upper lid onto the lower lid and leaves the left eye", () => {
    const out = run({ lidCloseR: 1 });
    expect(Math.abs(y(out, 159) - y(out, 145))).toBeLessThan(1);
    const left = [LEFT_EYE.outer, LEFT_EYE.inner, ...LEFT_EYE.upper, ...LEFT_EYE.lower, ...LEFT_EYE.iris];
    left.forEach((i) => {
      expect(x(out, i)).toBe(x(rig.positions, i));
      expect(y(out, i)).toBe(y(rig.positions, i));
    });
  });

  it("closes the left upper lid by the left lid travel", () => {
    const out = run({ lidCloseL: 1 });
    expect(Math.abs(y(out, 386) - y(out, 374))).toBeLessThan(1);
    expect(y(out, 159)).toBe(y(rig.positions, 159));
  });

  it("blinks both eyes without flipping a triangle", () => {
    expect(flippedTriangles(rig.positions, run({ lidCloseR: 1, lidCloseL: 1 }), tris)).toEqual([]);
  });

  it("ignores gaze: every vertex stays at its neutral position", () => {
    expect(run({ gazeX: 1, gazeY: -1 })).toEqual(rig.positions);
  });

  it("widens the mouth corners outward and leaves the centre column", () => {
    const out = run({ mouthWide: 1 });
    expect(x(out, 61)).toBeLessThan(x(rig.positions, 61) - 0.06 * rig.mouthWidth);
    expect(x(out, 291)).toBeGreaterThan(x(rig.positions, 291) + 0.06 * rig.mouthWidth);
    expect(x(rig.positions, 61) - x(out, 61)).toBeLessThanOrEqual(WIDE_PUSH * rig.mouthWidth + 1e-3);
    expect(x(out, 13)).toBe(x(rig.positions, 13));
  });

  it("rounds the mouth by pulling the corners toward the lip centre", () => {
    const out = run({ mouthRound: 1 });
    const width = (p: Float32Array): number => x(p, 291) - x(p, 61);
    expect(width(out)).toBeLessThan(width(rig.positions) - 0.05 * rig.mouthWidth);
    expect(x(out, 61) - x(rig.positions, 61)).toBeLessThanOrEqual(ROUND_PULL * rig.mouthWidth * 1.2);
    expect(flippedTriangles(rig.positions, out, tris)).toEqual([]);
  });

  it("rounds visibly for oh and ou while every viseme keeps its corners within 40% of the half mouth width", () => {
    expect(WIDE_PUSH).toBe(0.08);
    expect(ROUND_PULL).toBe(0.2);
    Object.values(VISEME_TARGETS).forEach((t) => {
      const out = run({ mouthWide: t.mouthWide, mouthRound: t.mouthRound });
      [61, 291].forEach((i) => expect(Math.abs(x(out, i) - x(rig.positions, i))).toBeLessThanOrEqual(0.2 * rig.mouthWidth + 1e-3));
    });
    const width = (p: Float32Array): number => x(p, 291) - x(p, 61);
    const ou = VISEME_TARGETS.ou;
    expect(width(rig.positions) - width(run({ mouthWide: ou.mouthWide, mouthRound: ou.mouthRound }))).toBeGreaterThan(0.15 * rig.mouthWidth);
  });

  it("lifts the mouth corners with a smile", () => {
    const out = run({ smile: 1 });
    expect(y(out, 61)).toBeLessThan(y(rig.positions, 61));
    expect(y(out, 291)).toBeLessThan(y(rig.positions, 291));
    expect(y(out, 10)).toBe(y(rig.positions, 10));
  });

  it("widens, smiles and lifts the brows without a visible flip", () => {
    expect(flippedTriangles(rig.positions, run({ mouthWide: 1, smile: 1, brow: 1 }), tris, SUBPIXEL_AREA)).toEqual([]);
  });

  it("raises the brows by 0.08 x face scale", () => {
    const out = run({ brow: 1 });
    RIGHT_BROW.forEach((i) => expect(y(rig.positions, i) - y(out, i)).toBeCloseTo(0.08 * rig.faceScale, 3));
    expect(y(out, 152)).toBe(y(rig.positions, 152));
  });

  it("leaves the outer ring, the border and the corners exactly still under head motion", () => {
    const out = run({ headTilt: TILT_4_DEG, headNod: 0.3, headLean: 1 });
    for (let i = OUTER; i < rig.vertexCount; i += 1) {
      expect(rig.weights.head[i]).toBe(0);
      expect([x(out, i), y(out, i)]).toEqual([x(rig.positions, i), y(rig.positions, i)]);
    }
  });

  it.each([
    ["+4 degrees", { headTilt: TILT_4_DEG }],
    ["-4 degrees with nod and lean", { headTilt: -TILT_4_DEG, headNod: 0.05, headLean: 0.5 }],
  ])("moves the top of the head ring with the head pose at %s, like the forehead (512 px)", (_label, pose) => {
    const small = buildRig(fixtureLandmarks(), 512);
    const p: FaceParams = { ...NEUTRAL_PARAMS, ...pose };
    const out = deformRig(small, p, new Float32Array(small.vertexCount * 2));
    const m = headAffine(small, p, new Float64Array(6));
    const miss = (i: number): number => {
      const [rx, ry] = [x(small.positions, i), y(small.positions, i)];
      return Math.hypot((m[0] ?? 0) * rx + (m[2] ?? 0) * ry + (m[4] ?? 0) - x(out, i), (m[1] ?? 0) * rx + (m[3] ?? 0) * ry + (m[5] ?? 0) - y(out, i));
    };
    const ring = Array.from({ length: OUTER - HEAD }, (_, k) => HEAD + k);
    const top = ring.reduce((best, i) => (y(small.positions, i) < y(small.positions, best) ? i : best), HEAD);
    [10, top].forEach((i) => expect(miss(i)).toBeLessThan(1));
    expect(Math.hypot(x(out, top) - x(small.positions, top), y(out, top) - y(small.positions, top))).toBeGreaterThan(5);
  });

  it("rotates the face about the pivot with headTilt", () => {
    const out = run({ headTilt: 0.07 });
    const [px, py] = rig.pivot;
    const angle = (p: Float32Array): number => Math.atan2(y(p, 10) - py, x(p, 10) - px);
    expect(angle(out) - angle(rig.positions)).toBeCloseTo(0.07, 4);
    expect(Math.hypot(x(out, 10) - px, y(out, 10) - py)).toBeCloseTo(Math.hypot(x(rig.positions, 10) - px, y(rig.positions, 10) - py), 2);
  });

  it("compresses the face vertically with headNod and scales it with headLean", () => {
    const [, py] = rig.pivot;
    const nod = run({ headNod: 0.3 });
    expect(y(nod, 10) - py).toBeCloseTo((y(rig.positions, 10) - py) * Math.cos(0.3), 2);
    const lean = run({ headLean: 1 });
    expect(y(lean, 10) - py).toBeCloseTo((y(rig.positions, 10) - py) * 1.03, 2);
  });

  it("applies the head transform after the face channels", () => {
    const out = run({ jawOpen: 1, headTilt: 0.07 });
    const [px, py] = rig.pivot;
    const dropped = y(rig.positions, 152) + JAW_DROP * rig.mouthWidth * (rig.weights.jaw[152] ?? 0);
    const [dx, dy] = [x(rig.positions, 152) - px, dropped - py];
    expect(x(out, 152)).toBeCloseTo(px + dx * Math.cos(0.07) - dy * Math.sin(0.07), 2);
    expect(y(out, 152)).toBeCloseTo(py + dx * Math.sin(0.07) + dy * Math.cos(0.07), 2);
  });

  it("writes into and returns the given buffer, repeatably", () => {
    const out = new Float32Array(rig.vertexCount * 2);
    const p = { ...NEUTRAL_PARAMS, jawOpen: 0.6, smile: 0.4, lidCloseR: 0.5, headTilt: 0.05 };
    expect(deformRig(rig, p, out)).toBe(out);
    const first = Float32Array.from(out);
    expect(deformRig(rig, p, out)).toBe(out);
    expect(out).toEqual(first);
  });

  it("does not touch the rig rest positions", () => {
    const rest = Float32Array.from(rig.positions);
    run({ jawOpen: 1, lipPress: 1, mouthRound: 1, lidCloseR: 1, headTilt: 0.1 });
    expect(rig.positions).toEqual(rest);
  });

  it("rejects an output buffer of the wrong length", () => {
    expect(() => deformRig(rig, NEUTRAL_PARAMS, new Float32Array(4))).toThrow(RangeError);
  });

  it("leaves the eye corners still under the mouth channels", () => {
    const out = run({ jawOpen: 1, mouthWide: 1, smile: 1 });
    [RIGHT_EYE.outer, RIGHT_EYE.inner].forEach((i) => expect(y(out, i)).toBe(y(rig.positions, i)));
  });
});
