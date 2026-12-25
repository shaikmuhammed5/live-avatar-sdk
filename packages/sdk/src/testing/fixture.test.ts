import { describe, expect, it } from "vitest";
import { CHIN, FOREHEAD, LEFT_EYE, NOSE_TIP, RIGHT_EYE } from "../face/indices";
import { LANDMARK_FLOATS } from "../core/landmarks-codec";
import { fixtureLandmarks } from "./fixture";

const xOf = (pts: Float32Array, i: number): number => pts[i * 2] ?? Number.NaN;
const yOf = (pts: Float32Array, i: number): number => pts[i * 2 + 1] ?? Number.NaN;
const dist = (pts: Float32Array, a: number, b: number): number =>
  Math.hypot(xOf(pts, a) - xOf(pts, b), yOf(pts, a) - yOf(pts, b));

describe("fixtureLandmarks", () => {
  const pts = fixtureLandmarks();

  it("holds 956 values in [0, 1]", () => {
    expect(pts.length).toBe(LANDMARK_FLOATS);
    expect(pts.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it("is upright: forehead above nose above chin", () => {
    expect(yOf(pts, CHIN)).toBeGreaterThan(yOf(pts, NOSE_TIP));
    expect(yOf(pts, NOSE_TIP)).toBeGreaterThan(yOf(pts, FOREHEAD));
  });

  it("puts the right eye left of the left eye", () => {
    expect(xOf(pts, RIGHT_EYE.outer)).toBeLessThan(xOf(pts, LEFT_EYE.outer));
  });

  it("scales the eyes 0.148 apart and anchors the eye-mouth midpoint at (0.5, 0.522)", () => {
    expect(dist(pts, RIGHT_EYE.iris[0] ?? 0, LEFT_EYE.iris[0] ?? 0)).toBeCloseTo(0.148, 4);
    const eyeMidX = (xOf(pts, 468) + xOf(pts, 473)) / 2;
    const eyeMidY = (yOf(pts, 468) + yOf(pts, 473)) / 2;
    const mouthMidX = (xOf(pts, 61) + xOf(pts, 291)) / 2;
    const mouthMidY = (yOf(pts, 61) + yOf(pts, 291)) / 2;
    expect((eyeMidX + mouthMidX) / 2).toBeCloseTo(0.5, 4);
    expect((eyeMidY + mouthMidY) / 2).toBeCloseTo(0.522, 4);
  });

  it("places 4 iris points at 0.2 x eye width around each iris centre", () => {
    const eyeWidth = dist(pts, RIGHT_EYE.outer, RIGHT_EYE.inner);
    const [centre, ...ring] = RIGHT_EYE.iris;
    for (const p of ring) expect(dist(pts, centre ?? 0, p)).toBeCloseTo(0.2 * eyeWidth, 4);
  });
});
