import { describe, expect, it } from "vitest";
import { fixtureLandmarks } from "../testing/fixture";
import { flippedTriangles, triangleList } from "../testing/geometry";
import { buildRig } from "../face/rig";
import { innerLipLineY } from "../face/weights";
import { FACE_OVAL, LIPS_INNER_LOWER, LIPS_INNER_UPPER, LIPS_OUTER_LOWER, LIPS_OUTER_UPPER, MOUTH_CORNERS } from "../face/indices";
import { createPrng } from "../motion/prng";
import { CROP_SIZE } from "./crop";
import { refineMouthSeam } from "./mouth-seam";
import type { Pixels } from "./pixels";

type Rgb = readonly [number, number, number];

const SKIN: Rgb = [217, 167, 130];
const INK: Rgb = [40, 24, 20];
const LIP: Rgb = [176, 74, 90];
const GAP: Rgb = [70, 25, 32];
const INNER = new Set([...LIPS_INNER_UPPER, ...LIPS_INNER_LOWER]);

const landmarksPx = (): Float32Array => Float32Array.from(fixtureLandmarks(), (v) => v * CROP_SIZE);
const lm = landmarksPx();
const at = (pts: Float32Array, i: number): readonly [number, number] => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const mouthWidth = Math.hypot(at(lm, MOUTH_CORNERS[0] ?? 0)[0] - at(lm, MOUTH_CORNERS[1] ?? 0)[0], at(lm, MOUTH_CORNERS[0] ?? 0)[1] - at(lm, MOUTH_CORNERS[1] ?? 0)[1]);
const [left, right] = [at(lm, LIPS_INNER_UPPER[0] ?? 0)[0], at(lm, LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1] ?? 0)[0]];

function canvas(color: Rgb, noise = 0): Pixels {
  const rng = createPrng(7);
  const data = new Uint8ClampedArray(CROP_SIZE * CROP_SIZE * 4);
  for (let i = 0; i < CROP_SIZE * CROP_SIZE; i += 1) {
    const n = noise > 0 ? Math.round((rng() * 2 - 1) * noise) : 0;
    data.set([color[0] + n, color[1] + n, color[2] + n, 255], i * 4);
  }
  return { data, width: CROP_SIZE, height: CROP_SIZE };
}

/** Paints rows whose centres lie within [top(x), bottom(x)] in every column between x0 and x1. */
function band(px: Pixels, x0: number, x1: number, top: (x: number) => number, bottom: (x: number) => number, color: Rgb): void {
  for (let x = Math.floor(x0); x <= Math.ceil(x1); x += 1) {
    for (let y = Math.ceil(top(x + 0.5) - 0.5); y + 0.5 <= bottom(x + 0.5); y += 1) px.data.set([...color, 255], (y * px.width + x) * 4);
  }
}

const seamAt = (pts: Float32Array, x: number): number => innerLipLineY(pts, x);
const polyline = (ids: readonly number[]) => (x: number): number => {
  const line = ids.map((i) => at(lm, i)).sort((a, b) => a[0] - b[0]);
  const k = Math.max(1, Math.min(line.length - 1, line.findIndex((p) => p[0] >= x)));
  const [a, b] = [line[k - 1] ?? [0, 0], line[k] ?? [0, 0]];
  return a[1] + ((x - a[0]) / (b[0] - a[0] || 1)) * (b[1] - a[1]);
};

/** Ink line 2 px thick, centred `offset(x)` px below the landmark seam (negative is above). */
function inked(offset: (x: number) => number, noise = 0): Pixels {
  const px = canvas(SKIN, noise);
  const line = (x: number): number => seamAt(lm, x) + offset(x);
  band(px, left - 4, right + 4, (x) => line(x) - 1, (x) => line(x) + 1, INK);
  return px;
}

/** Worst distance, over the inner-lip columns, between the refined seam and the target curve. */
function seamError(out: Float32Array, target: (x: number) => number): number {
  return Math.max(...LIPS_INNER_UPPER.map((id, k) => {
    const [x, yu] = at(out, id);
    const yl = at(out, LIPS_INNER_LOWER[k] ?? id)[1];
    return Math.abs((yu + yl) / 2 - target(x));
  }));
}

const maxShift = (a: Float32Array, b: Float32Array): number => Math.max(...Array.from(a, (v, k) => Math.abs(v - (b[k] ?? 0))));

describe("refineMouthSeam", () => {
  it("moves the seam onto an ink line drawn 6 px above it, within 1 px", () => {
    const out = refineMouthSeam(inked(() => -6), lm);
    expect(seamError(lm, (x) => seamAt(lm, x) - 6)).toBeGreaterThan(5);
    expect(seamError(out, (x) => seamAt(lm, x) - 6)).toBeLessThan(1);
  });

  it("follows a slanted ink line column by column", () => {
    const slant = (x: number): number => -3 + 0.06 * (x - CROP_SIZE / 2);
    const out = refineMouthSeam(inked(slant, 6), lm);
    expect(seamError(out, (x) => seamAt(lm, x) + slant(x))).toBeLessThan(1);
  });

  it("carries only the lip region: nothing beyond 1.2 x the mouth half-width moves, face-oval points at mouth height included", () => {
    const out = refineMouthSeam(inked(() => -6), landmarksPx());
    const centre = (at(lm, MOUTH_CORNERS[0] ?? 0)[0] + at(lm, MOUTH_CORNERS[1] ?? 0)[0]) / 2;
    const mouthY = at(lm, 13)[1];
    const ovalAtMouth = [...FACE_OVAL].sort((a, b) => Math.abs(at(lm, a)[1] - mouthY) - Math.abs(at(lm, b)[1] - mouthY)).slice(0, 2);
    [...ovalAtMouth, ...FACE_OVAL].forEach((i) => expect(out[i * 2 + 1]).toBe(lm[i * 2 + 1]));
    for (let i = 0; i < 478; i += 1) {
      if (Math.abs(at(lm, i)[0] - centre) > 1.2 * (mouthWidth / 2)) expect(out[i * 2 + 1]).toBe(lm[i * 2 + 1]);
    }
  });

  it("moves upper and lower inner points together, carries the lips along, leaves the rest of the face and the input alone", () => {
    const input = landmarksPx();
    const out = refineMouthSeam(inked(() => -6), input);
    expect(out).not.toBe(input);
    expect(input).toEqual(lm);
    const carry = 0.3 * mouthWidth;
    const [top, bottom] = [Math.min(...LIPS_INNER_UPPER.map((i) => at(lm, i)[1])), Math.max(...LIPS_INNER_LOWER.map((i) => at(lm, i)[1]))];
    for (let i = 0; i < 478; i += 1) {
      if (INNER.has(i)) continue;
      expect(out[i * 2]).toBe(input[i * 2]);
      const shift = (out[i * 2 + 1] ?? 0) - (input[i * 2 + 1] ?? 0);
      expect(shift).toBeLessThanOrEqual(0);
      expect(shift).toBeGreaterThanOrEqual(-6.5);
      const y = input[i * 2 + 1] ?? 0;
      if (y < top - carry || y > bottom + carry) expect(shift).toBe(0);
    }
    expect((out[0 * 2 + 1] ?? 0) - (input[0 * 2 + 1] ?? 0)).toBeLessThan(-1);
    LIPS_INNER_UPPER.forEach((id, k) => {
      const lower = LIPS_INNER_LOWER[k] ?? id;
      expect(out[id * 2]).toBe(input[id * 2]);
      expect((out[id * 2 + 1] ?? 0) - (input[id * 2 + 1] ?? 0)).toBeCloseTo((out[lower * 2 + 1] ?? 0) - (input[lower * 2 + 1] ?? 0), 5);
    });
  });

  it("caps the shift at 0.1 x mouth width", () => {
    const out = refineMouthSeam(inked(() => -8), lm);
    const shift = (at(out, 13)[1] - at(lm, 13)[1]);
    expect(0.1 * mouthWidth).toBeLessThan(8);
    expect(shift).toBeCloseTo(-0.1 * mouthWidth, 3);
  });

  it("changes a photo-like mouth (dark gap between red lips on the seam) by under 1 px", () => {
    const px = canvas(SKIN, 4);
    band(px, at(lm, 61)[0], at(lm, 291)[0], polyline(LIPS_OUTER_UPPER), polyline(LIPS_OUTER_LOWER), LIP);
    band(px, left, right, (x) => Math.min(polyline(LIPS_INNER_UPPER)(x), seamAt(lm, x) - 1), (x) => Math.max(polyline(LIPS_INNER_LOWER)(x), seamAt(lm, x) + 1), GAP);
    expect(maxShift(refineMouthSeam(px, lm), lm)).toBeLessThan(1);
  });

  it("does nothing without a mouth line (low contrast) or when the shift is under 1 px", () => {
    expect(refineMouthSeam(canvas(SKIN, 6), lm)).toEqual(lm);
    expect(refineMouthSeam(inked(() => 0.6), lm)).toEqual(lm);
  });

  it("keeps the rig free of folded triangles after a full-cap shift", () => {
    const out = refineMouthSeam(inked(() => -8), lm);
    const [rest, moved] = [buildRig(Float32Array.from(lm, (v) => v / CROP_SIZE), CROP_SIZE), buildRig(Float32Array.from(out, (v) => v / CROP_SIZE), CROP_SIZE)];
    expect(flippedTriangles(rest.positions, moved.positions, triangleList(rest.indices))).toEqual([]);
  });

  it("rejects landmarks of the wrong length", () => {
    expect(() => refineMouthSeam(canvas(SKIN), new Float32Array(10))).toThrow(RangeError);
  });
});
