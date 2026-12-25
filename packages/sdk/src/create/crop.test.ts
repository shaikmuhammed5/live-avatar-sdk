import { describe, expect, it } from "vitest";
import { createPrng } from "../motion/prng";
import { fixtureLandmarks } from "../testing/fixture";
import { AvatarError } from "../core/errors";
import { computeCrop, CROP_SIZE, remapLandmarks } from "./crop";

const W = 1600;
const H = 1200;
const PX_TOLERANCE = 1;

interface Placement {
  readonly s: number;
  readonly tx: number;
  readonly ty: number;
}

function bounds(lm: Float32Array, axis: 0 | 1): readonly [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = axis; i < lm.length; i += 2) {
    const v = (lm[i] ?? 0) * CROP_SIZE;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return [lo, hi];
}

function sourceFrom(fixture: Float32Array, p: Placement): Float32Array {
  const out = new Float32Array(fixture.length);
  for (let i = 0; i < fixture.length; i += 2) {
    out[i] = (((fixture[i] ?? 0) * CROP_SIZE - p.tx) / p.s) / W;
    out[i + 1] = (((fixture[i + 1] ?? 0) * CROP_SIZE - p.ty) / p.s) / H;
  }
  return out;
}

function randomPlacement(fixture: Float32Array, next: () => number): Placement {
  const s = 0.6 + next();
  const [x0, x1] = bounds(fixture, 0);
  const [y0, y1] = bounds(fixture, 1);
  const tx = x1 - W * s + next() * (x0 - (x1 - W * s));
  const ty = y1 - H * s + next() * (y0 - (y1 - H * s));
  return { s, tx, ty };
}

const FIXTURE_INTER_EYE = 0.148;
const FIXTURE_EYE_MOUTH = 0.16359;
const FIXTURE_ANCHOR = [0.5, 0.522] as const;

interface Ratios {
  readonly interEye: number;
  readonly eyeMouth: number;
}

function fixtureRatios(fixture: Float32Array): Ratios {
  const at = (i: number): readonly [number, number] => [fixture[i * 2] ?? 0, fixture[i * 2 + 1] ?? 0];
  const [r, l, a, b] = [at(468), at(473), at(61), at(291)];
  const eyeMid = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2] as const;
  const mouthMid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  return {
    interEye: Math.hypot(r[0] - l[0], r[1] - l[1]),
    eyeMouth: Math.hypot(eyeMid[0] - mouthMid[0], eyeMid[1] - mouthMid[1]),
  };
}

// The fixture keeps the 0.148 inter-eye ratio but its eye-to-mouth ratio is ~0.1636, not the 0.146 template value.
// The crop therefore lands on the fixture scaled about the anchor by this factor.
function impliedShrink(fixture: Float32Array): number {
  const { interEye, eyeMouth } = fixtureRatios(fixture);
  return (0.148 / interEye + 0.146 / eyeMouth) / 2;
}

function similarityOf(fixture: Float32Array, k: number): Float32Array {
  return fixture.map((v, i) => FIXTURE_ANCHOR[i % 2]! + (v - FIXTURE_ANCHOR[i % 2]!) * k);
}

describe("computeCrop and remapLandmarks", () => {
  it("documents the fixture ratios that the template constants are compared against", () => {
    const { interEye, eyeMouth } = fixtureRatios(fixtureLandmarks());
    expect(interEye).toBeCloseTo(FIXTURE_INTER_EYE, 4);
    expect(eyeMouth).toBeCloseTo(FIXTURE_EYE_MOUTH, 4);
  });

  it("returns the fixture landmarks (up to its own ratio similarity) for a face at a random offset and scale", () => {
    const fixture = fixtureLandmarks();
    const next = createPrng(2024);
    for (let trial = 0; trial < 12; trial += 1) {
      const placement = randomPlacement(fixture, next);
      const source = sourceFrom(fixture, placement);
      const crop = computeCrop(source, W, H);
      const back = remapLandmarks(source, W, H, crop);
      const expected = similarityOf(fixture, impliedShrink(fixture));
      let worst = 0;
      for (let i = 0; i < fixture.length; i += 1) {
        worst = Math.max(worst, Math.abs(((back[i] ?? 0) - (expected[i] ?? 0)) * CROP_SIZE));
      }
      expect(worst).toBeLessThan(PX_TOLERANCE);
    }
  });

  it("recovers the scale and offset of the placement", () => {
    const fixture = fixtureLandmarks();
    const placement: Placement = { s: 1, tx: 0, ty: 0 };
    const crop = computeCrop(sourceFrom(fixture, placement), W, H);
    const k = impliedShrink(fixture);
    expect(crop.scale).toBeCloseTo(k, 3);
    expect(crop.tx).toBeCloseTo(FIXTURE_ANCHOR[0] * CROP_SIZE * (1 - k), 0);
    expect(crop.ty).toBeCloseTo(FIXTURE_ANCHOR[1] * CROP_SIZE * (1 - k), 0);
    expect(crop.tight).toBe(false);
  });

  it("flags a face close to the image edge as tight", () => {
    const fixture = fixtureLandmarks();
    const [x0] = bounds(fixture, 0);
    const crop = computeCrop(sourceFrom(fixture, { s: 1, tx: x0, ty: 0 }), W, H);
    expect(crop.tight).toBe(true);
  });

  it("returns frozen crops", () => {
    const crop = computeCrop(sourceFrom(fixtureLandmarks(), { s: 1, tx: 0, ty: 0 }), W, H);
    expect(Object.isFrozen(crop)).toBe(true);
  });

  it("throws INVALID_INPUT when the eyes coincide", () => {
    const degenerate = new Float32Array(956).fill(0.5);
    expect(() => computeCrop(degenerate, W, H)).toThrowError(AvatarError);
  });
});
