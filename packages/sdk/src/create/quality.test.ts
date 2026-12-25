import { describe, expect, it } from "vitest";
import { fixtureLandmarks } from "../testing/fixture";
import { checkQuality } from "./quality";

const W = 640;
const H = 640;
const RIGHT_IRIS = 468;
const LEFT_IRIS = 473;
const LOWER_INNER_LIP = 14;
const MOUTH_RIGHT = 61;
const MOUTH_LEFT = 291;

function transform(pts: Float32Array, fn: (x: number, y: number) => readonly [number, number]): Float32Array {
  const out = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y] = fn(pts[i] ?? 0, pts[i + 1] ?? 0);
    out[i] = x;
    out[i + 1] = y;
  }
  return out;
}

const codes = (faces: readonly Float32Array[]): readonly string[] => checkQuality(faces, W, H).map((i) => i.code);

describe("checkQuality", () => {
  it("passes the canonical fixture with no issues", () => {
    expect(checkQuality([fixtureLandmarks()], W, H)).toEqual([]);
  });

  it("flags tilted when the face is rotated 20 degrees", () => {
    const rad = (20 * Math.PI) / 180;
    const rotated = transform(fixtureLandmarks(), (x, y) => {
      const dx = x - 0.5;
      const dy = y - 0.5;
      return [0.5 + dx * Math.cos(rad) - dy * Math.sin(rad), 0.5 + dx * Math.sin(rad) + dy * Math.cos(rad)];
    });
    expect(codes([rotated])).toContain("tilted");
  });

  it("flags tooSmall when the eyes are 30 px apart", () => {
    const pts = fixtureLandmarks();
    const eyeGap = Math.hypot(
      ((pts[RIGHT_IRIS * 2] ?? 0) - (pts[LEFT_IRIS * 2] ?? 0)) * W,
      ((pts[RIGHT_IRIS * 2 + 1] ?? 0) - (pts[LEFT_IRIS * 2 + 1] ?? 0)) * H,
    );
    const k = 30 / eyeGap;
    const small = transform(pts, (x, y) => [0.5 + (x - 0.5) * k, 0.5 + (y - 0.5) * k]);
    expect(codes([small])).toEqual(["tooSmall"]);
  });

  it("flags mouthOpen when the lower inner lip drops 0.2 mouth widths", () => {
    const pts = fixtureLandmarks();
    const width = Math.hypot(
      ((pts[MOUTH_RIGHT * 2] ?? 0) - (pts[MOUTH_LEFT * 2] ?? 0)) * W,
      ((pts[MOUTH_RIGHT * 2 + 1] ?? 0) - (pts[MOUTH_LEFT * 2 + 1] ?? 0)) * H,
    );
    const open = Float32Array.from(pts);
    open[LOWER_INNER_LIP * 2 + 1] = (open[LOWER_INNER_LIP * 2 + 1] ?? 0) + (0.2 * width) / H;
    expect(codes([open])).toEqual(["mouthOpen"]);
  });

  it("flags cutOff when the face is shifted left by 0.6", () => {
    const shifted = transform(fixtureLandmarks(), (x, y) => [x - 0.6, y]);
    expect(codes([shifted])).toEqual(["cutOff"]);
  });

  it("flags turned when one side of the face is foreshortened", () => {
    const pts = fixtureLandmarks();
    const turned = transform(pts, (x, y) => [x > 0.5 ? 0.5 + (x - 0.5) * 0.1 : x, y]);
    expect(codes([turned])).toContain("turned");
  });

  it("returns only noFace for zero faces", () => {
    expect(codes([])).toEqual(["noFace"]);
  });

  it("returns only multipleFaces for two faces", () => {
    expect(codes([fixtureLandmarks(), fixtureLandmarks()])).toEqual(["multipleFaces"]);
  });

  it("reports issues in stable order with frozen output", () => {
    const rad = (20 * Math.PI) / 180;
    const bad = transform(fixtureLandmarks(), (x, y) => {
      const dx = (x - 0.5) * 0.1;
      const dy = (y - 0.5) * 0.1;
      return [0.5 + dx * Math.cos(rad) - dy * Math.sin(rad) - 0.6, 0.5 + dx * Math.sin(rad) + dy * Math.cos(rad)];
    });
    const result = checkQuality([bad], W, H);
    expect(result.map((i) => i.code)).toEqual(["tooSmall", "tilted", "cutOff"]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result[0])).toBe(true);
    expect(result.every((i) => i.message.length > 0)).toBe(true);
  });
});
