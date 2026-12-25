import { describe, expect, it } from "vitest";
import { MAX_BOTTOM_GAP, SIDE_CUT_INSET, SIDE_CUT_ROWS, bottomGap, framingProblem, sideCut } from "./framing.mjs";

const alphaWith = (width: number, height: number, lastOpaqueRow: number): Uint8Array => {
  const alpha = new Uint8Array(width * height);
  if (lastOpaqueRow >= 0) alpha.fill(255, 0, (lastOpaqueRow + 1) * width);
  return alpha;
};

/** A torso whose left and right edges at row y come from edgeAt(y), measured in from each side. */
const torso = (size: number, edgeAt: (y: number) => number): Uint8Array => {
  const alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const inset = Math.round(edgeAt(y));
    alpha.fill(255, y * size + inset, (y + 1) * size - inset);
  }
  return alpha;
};

describe("bottomGap", () => {
  it("is 0 when the body reaches the last row", () => {
    expect(bottomGap(alphaWith(4, 10, 9), 4, 10)).toBe(0);
  });

  it("counts transparent rows under the lowest opaque one", () => {
    expect(bottomGap(alphaWith(4, 10, 6), 4, 10)).toBe(3);
  });

  it("ignores faint alpha such as a soft shadow", () => {
    const alpha = alphaWith(4, 10, 6);
    alpha.fill(40, 7 * 4, 10 * 4);
    expect(bottomGap(alpha, 4, 10)).toBe(3);
  });

  it("is the full height for an empty image", () => {
    expect(bottomGap(alphaWith(4, 10, -1), 4, 10)).toBe(10);
  });
});

describe("sideCut", () => {
  const SIZE = 200;

  it("finds a straight vertical edge running up from the bottom inside the frame", () => {
    const alpha = torso(SIZE, (y) => (y > 100 ? 40 : 40 + (100 - y)));
    const cut = sideCut(alpha, SIZE, SIZE);
    expect(cut).toMatchObject({ side: "left", inset: 40 });
    expect(cut?.rows).toBeGreaterThanOrEqual(95);
  });

  it("ignores a shoulder that slopes out to the frame edge", () => {
    const alpha = torso(SIZE, (y) => Math.max(0, 120 - y));
    expect(sideCut(alpha, SIZE, SIZE)).toBeUndefined();
  });

  it("ignores a straight edge that hugs the frame side", () => {
    const alpha = torso(SIZE, () => SIDE_CUT_INSET - 5);
    expect(sideCut(alpha, SIZE, SIZE)).toBeUndefined();
  });

  it("tolerates 2px of jitter along the cut", () => {
    const alpha = torso(SIZE, (y) => (y > 100 ? 40 + (y % 3) : 140 - y));
    expect(sideCut(alpha, SIZE, SIZE)?.rows).toBeGreaterThanOrEqual(SIDE_CUT_ROWS);
  });

  it("starts at the lowest opaque row when a few rows under it are empty", () => {
    const alpha = torso(SIZE, (y) => (y > 100 ? 40 : 140 - y));
    alpha.fill(0, (SIZE - 4) * SIZE);
    expect(sideCut(alpha, SIZE, SIZE)?.inset).toBe(40);
  });
});

describe("framingProblem", () => {
  const ok = { bottomGap: 0, sideCut: undefined };

  it("accepts a gap up to MAX_BOTTOM_GAP and no side cut", () => {
    expect(framingProblem({ ...ok, bottomGap: MAX_BOTTOM_GAP })).toBeUndefined();
  });

  it("rejects a floating torso with a readable reason", () => {
    expect(framingProblem({ ...ok, bottomGap: MAX_BOTTOM_GAP + 1 })).toBe(
      `torso ends ${MAX_BOTTOM_GAP + 1}px above the frame bottom`,
    );
  });

  it("rejects a shoulder cut by a straight edge", () => {
    expect(framingProblem({ ...ok, sideCut: { side: "left", rows: 60, inset: 45 } })).toBe(
      "left shoulder cut by a straight edge 45px inside the frame (60 rows)",
    );
  });
});
