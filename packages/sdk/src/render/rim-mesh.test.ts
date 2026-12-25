import { describe, expect, it } from "vitest";
import { RIM_VERTS_PER_POINT, fillRimTriangles } from "./rim-mesh";

const area = (o: Float32Array, k: number): number => {
  const [ax, ay, bx, by, cx, cy] = [0, 1, 2, 3, 4, 5].map((j) => o[k * 6 + j] ?? 0) as [number, number, number, number, number, number];
  return Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
};

describe("fillRimTriangles", () => {
  const square = Float32Array.from([0, 0, 10, 0, 10, 10, 10, 10, 0, 10]);

  it("emits a quad and a bevel per distinct point, skipping repeated points", () => {
    const out = new Float32Array(64 * 2);
    const count = fillRimTriangles(square, 1, out, 0, 64);
    expect(count).toBe(4 * RIM_VERTS_PER_POINT);
  });

  it("covers each side with a band of the given width", () => {
    const out = new Float32Array(64 * 2);
    const count = fillRimTriangles(square, 1, out, 0, 64);
    let quads = 0;
    for (let t = 0; t < count / 3; t += 3) quads += area(out, t) + area(out, t + 1);
    expect(quads).toBeCloseTo(4 * 10 * 2, 5);
  });

  it("puts every bevel on the outside of the turn", () => {
    const out = new Float32Array(64 * 2);
    fillRimTriangles(square, 1, out, 0, 64);
    for (let s = 0; s < 4; s += 1) {
      const o = (s * RIM_VERTS_PER_POINT + 6) * 2;
      const [px, py, ax, ay, bx, by] = [0, 1, 2, 3, 4, 5].map((j) => out[o + j] ?? 0) as number[];
      const outside = (x: number, y: number): boolean => x < 0 || x > 10 || y < 0 || y > 10;
      expect(outside((ax! + bx!) / 2 + (ax! + bx! - 2 * px!) * 0.1, (ay! + by!) / 2 + (ay! + by! - 2 * py!) * 0.1)).toBe(true);
    }
  });

  it("writes nothing when the buffer is too small or the loop is degenerate", () => {
    const out = new Float32Array(8);
    expect(fillRimTriangles(square, 1, out, 0, 4)).toBe(0);
    expect(fillRimTriangles(Float32Array.from([1, 1, 1, 1]), 1, out, 0, 64)).toBe(0);
  });
});
