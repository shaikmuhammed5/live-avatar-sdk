import { describe, expect, it } from "vitest";
import { createPrng } from "../motion/prng";
import { fixtureLandmarks } from "../testing/fixture";
import { paintPortrait, sameBytes, type Backdrop } from "../testing/portrait";
import { NOSE_TIP } from "../face/indices";
import { removeBackground } from "./background";

const SIZE = 320;
const gradient: Backdrop = (x, y) => [60 + (100 * x) / SIZE, 80 + (60 * y) / SIZE, 150 - (40 * x) / SIZE];

function alphaAt(data: Uint8ClampedArray, x: number, y: number): number {
  return data[(Math.round(y) * SIZE + Math.round(x)) * 4 + 3] ?? -1;
}

describe("removeBackground", () => {
  it("cuts a plain gradient backdrop and keeps the face", () => {
    const lm = fixtureLandmarks();
    const result = removeBackground(paintPortrait(SIZE, { backdrop: gradient, noise: 2 }), lm);
    expect(result.applied).toBe(true);
    expect(result.residual).toBeLessThan(9);
    const { data } = result.pixels;
    for (const [x, y] of [[0, 0], [SIZE - 1, 0], [0, SIZE - 1], [SIZE - 1, SIZE - 1]] as const) {
      expect(alphaAt(data, x, y)).toBe(0);
    }
    expect(alphaAt(data, (lm[NOSE_TIP * 2] ?? 0) * SIZE, (lm[NOSE_TIP * 2 + 1] ?? 0) * SIZE)).toBe(255);
  });

  it("feathers the cut edge with intermediate alpha values", () => {
    const { pixels } = removeBackground(paintPortrait(SIZE, { backdrop: gradient }), fixtureLandmarks());
    const alphas = new Set<number>();
    for (let i = 3; i < pixels.data.length; i += 4) alphas.add(pixels.data[i] ?? 0);
    expect([...alphas].some((a) => a > 0 && a < 255)).toBe(true);
  });

  it("leaves a noisy backdrop untouched", () => {
    const rng = createPrng(9);
    const noisy: Backdrop = () => [rng() * 255, rng() * 255, rng() * 255];
    const input = paintPortrait(SIZE, { backdrop: noisy });
    const before = new Uint8ClampedArray(input.data);
    const result = removeBackground(input, fixtureLandmarks());
    expect(result.applied).toBe(false);
    expect(result.residual).toBeGreaterThan(9);
    expect(sameBytes(result.pixels.data, before)).toBe(true);
    expect(sameBytes(input.data, before)).toBe(true);
  });

  it("does not mutate the input when it applies", () => {
    const input = paintPortrait(SIZE, { backdrop: gradient });
    const before = new Uint8ClampedArray(input.data);
    removeBackground(input, fixtureLandmarks());
    expect(sameBytes(input.data, before)).toBe(true);
  });
});
