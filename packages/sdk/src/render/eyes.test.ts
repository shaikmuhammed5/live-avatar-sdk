import { describe, expect, it } from "vitest";
import { buildRig } from "../face/rig";
import { deformRig } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { LEFT_EYE, RIGHT_EYE, type EyeIndices } from "../face/indices";
import { fixtureLandmarks } from "../testing/fixture";
import { buildEyeOverlays } from "./eyes";

const SIZE = 640;
const GAZE_GAIN = 0.12;

describe("buildEyeOverlays", () => {
  const rig = buildRig(fixtureLandmarks(), SIZE);
  const build = (p: Partial<FaceParams>) => {
    const params = { ...NEUTRAL_PARAMS, ...p };
    return buildEyeOverlays(rig, deformRig(rig, params, new Float32Array(rig.vertexCount * 2)), params);
  };
  const eyeWidth = (eye: EyeIndices): number =>
    Math.hypot(
      (rig.positions[eye.outer * 2] ?? 0) - (rig.positions[eye.inner * 2] ?? 0),
      (rig.positions[eye.outer * 2 + 1] ?? 0) - (rig.positions[eye.inner * 2 + 1] ?? 0),
    );

  it("is not visible with neutral gaze", () => {
    const [right, left] = build({});
    expect(right.visible).toBe(false);
    expect(left.visible).toBe(false);
    expect(right.dx).toBe(0);
    expect(right.dy).toBe(0);
  });

  it("offsets both eyes by 0.12 x eye width for gazeX 1", () => {
    const [right, left] = build({ gazeX: 1 });
    expect(Math.abs(right.dx - GAZE_GAIN * eyeWidth(RIGHT_EYE))).toBeLessThan(0.01);
    expect(Math.abs(left.dx - GAZE_GAIN * eyeWidth(LEFT_EYE))).toBeLessThan(0.01);
    expect(right.dy).toBe(0);
    expect(right.visible).toBe(true);
    expect(left.visible).toBe(true);
  });

  it("moves toward image +y for gazeY 1", () => {
    const [right] = build({ gazeY: 1 });
    expect(Math.abs(right.dy - GAZE_GAIN * eyeWidth(RIGHT_EYE))).toBeLessThan(0.01);
    expect(right.dx).toBe(0);
  });

  it("hides only the right overlay when lidCloseR is 1", () => {
    const [right, left] = build({ gazeX: 1, lidCloseR: 1 });
    expect(right.visible).toBe(false);
    expect(left.visible).toBe(true);
  });

  it("builds a 16 point opening polygon and freezes the result", () => {
    const eyes = build({ gazeX: 1 });
    expect(eyes[0].loop.length).toBe(16 * 2);
    expect(eyes[1].loop.length).toBe(16 * 2);
    expect(Object.isFrozen(eyes)).toBe(true);
    expect(Object.isFrozen(eyes[0])).toBe(true);
  });

  it("starts the loop at the deformed outer corner", () => {
    const [right] = build({ gazeX: 1 });
    expect(right.loop[0]).toBe(rig.positions[RIGHT_EYE.outer * 2]);
    expect(right.loop[1]).toBe(rig.positions[RIGHT_EYE.outer * 2 + 1]);
  });

  it("gives the identity transform for neutral params", () => {
    const [right, left] = build({});
    [...right.transform, ...left.transform].forEach((v, k) => expect(v).toBeCloseTo([1, 0, 0, 1, 0, 0][k % 6] ?? NaN, 12));
  });

  it("maps the rest outer corner to the deformed outer corner under headTilt 0.07", () => {
    const params = { ...NEUTRAL_PARAMS, headTilt: 0.07, gazeX: 0.5 };
    const verts = deformRig(rig, params, new Float32Array(rig.vertexCount * 2));
    const eyes = buildEyeOverlays(rig, verts, params);
    [RIGHT_EYE, LEFT_EYE].forEach((eye, k) => {
      const [a, b, c, d, e, f] = eyes[k]?.transform ?? [1, 0, 0, 1, 0, 0];
      const [x, y] = [rig.positions[eye.outer * 2] ?? 0, rig.positions[eye.outer * 2 + 1] ?? 0];
      expect(Math.abs(a * x + c * y + e - (verts[eye.outer * 2] ?? 0))).toBeLessThan(0.01);
      expect(Math.abs(b * x + d * y + f - (verts[eye.outer * 2 + 1] ?? 0))).toBeLessThan(0.01);
      expect(Math.hypot(a, b)).toBeGreaterThan(0.9);
      expect(Math.abs(b)).toBeGreaterThan(0.01);
    });
  });
});
