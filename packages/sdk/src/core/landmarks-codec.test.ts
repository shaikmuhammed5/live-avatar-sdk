import { describe, expect, it } from "vitest";
import { createPrng } from "../motion/prng";
import { AvatarError } from "./errors";
import {
  LANDMARK_COUNT,
  LANDMARK_FLOATS,
  decodeLandmarks,
  encodeLandmarks,
} from "./landmarks-codec";

const MIN = -0.25;
const MAX = 1.25;
const STEP = 1.5 / 65535;

function randomPoints(count: number): Float32Array {
  const next = createPrng(1234);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = MIN + next() * (MAX - MIN);
  return out;
}

describe("landmarks codec", () => {
  it("exposes bundle constants", () => {
    expect(LANDMARK_COUNT).toBe(478);
    expect(LANDMARK_FLOATS).toBe(956);
  });

  it("round-trips 956 floats within 1/43690", () => {
    const input = randomPoints(LANDMARK_FLOATS);
    const output = decodeLandmarks(encodeLandmarks(input));
    expect(output).toHaveLength(LANDMARK_FLOATS);
    for (let i = 0; i < input.length; i += 1) {
      expect(Math.abs(output[i]! - input[i]!)).toBeLessThanOrEqual(1 / 43690);
    }
    expect(STEP).toBeLessThanOrEqual(1 / 43690);
  });

  it("clamps values outside [-0.25, 1.25]", () => {
    const input = new Float32Array(LANDMARK_FLOATS);
    input[0] = -1;
    input[1] = 2;
    const output = decodeLandmarks(encodeLandmarks(input));
    expect(output[0]).toBeCloseTo(-0.25, 6);
    expect(output[1]).toBeCloseTo(1.25, 6);
  });

  it("encodes to 2552 base64 chars", () => {
    const encoded = encodeLandmarks(randomPoints(LANDMARK_FLOATS));
    expect(encoded).toHaveLength(2552);
  });

  it("rejects wrong length", () => {
    const short = encodeLandmarks(randomPoints(936));
    expect(() => decodeLandmarks(short)).toThrow(AvatarError);
    try {
      decodeLandmarks(short);
      expect.unreachable();
    } catch (err) {
      expect((err as AvatarError).code).toBe("INVALID_MANIFEST");
    }
  });

  it("rejects malformed base64", () => {
    expect(() => decodeLandmarks("***not base64***")).toThrow(AvatarError);
  });
});
