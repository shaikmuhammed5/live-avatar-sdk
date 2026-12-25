import { describe, expect, it } from "vitest";
import { LEFT_EYE, LIP_COLOR_PAIRS } from "../face/indices";
import { fixtureLandmarks, fixtureTexture } from "./fixture";

const SIZE = 256;

function pixelAt(canvas: OffscreenCanvas, nx: number, ny: number): readonly number[] {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  return [...ctx.getImageData(Math.round(nx * SIZE), Math.round(ny * SIZE), 1, 1).data];
}

describe("fixtureTexture", () => {
  const canvas = fixtureTexture(SIZE);
  const pts = fixtureLandmarks();

  it("is a square canvas of the requested size", () => {
    expect([canvas.width, canvas.height]).toEqual([SIZE, SIZE]);
  });

  it("draws a dark iris at the iris centre", () => {
    const id = LEFT_EYE.iris[0] ?? 0;
    const [r = 255, g = 255, b = 255] = pixelAt(canvas, pts[id * 2] ?? 0, pts[id * 2 + 1] ?? 0);
    expect(r + g + b).toBeLessThan(150);
  });

  it("draws lip colour between the inner and outer lower lip", () => {
    const [a, b] = LIP_COLOR_PAIRS[2] ?? [14, 17];
    const x = ((pts[a * 2] ?? 0) + (pts[b * 2] ?? 0)) / 2;
    const y = ((pts[a * 2 + 1] ?? 0) + (pts[b * 2 + 1] ?? 0)) / 2;
    const [r = 0, g = 255] = pixelAt(canvas, x, y);
    expect(r).toBeGreaterThan(g + 60);
  });
});
