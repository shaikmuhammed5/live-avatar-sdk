import { describe, expect, it } from "vitest";
import { between, createPrng, randomAt } from "./prng";

const take = (seed: number, n: number): number[] => {
  const next = createPrng(seed);
  return Array.from({ length: n }, () => next());
};

describe("createPrng", () => {
  it("gives the same first 5 values for the same seed", () => {
    expect(take(42, 5)).toEqual(take(42, 5));
  });

  it("gives different sequences for different seeds", () => {
    expect(take(1, 5)).not.toEqual(take(2, 5));
  });

  it("stays within [0, 1)", () => {
    for (const v of take(7, 1000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("randomAt", () => {
  it("is pure per (seed, index) and varies with index", () => {
    expect(randomAt(5, 3)).toBe(randomAt(5, 3));
    expect(randomAt(5, 3)).not.toBe(randomAt(5, 4));
    expect(randomAt(5, 3)).not.toBe(randomAt(6, 3));
  });
});

describe("between", () => {
  it("maps [0,1) onto [lo,hi)", () => {
    expect(between(2, 4, 0)).toBe(2);
    expect(between(2, 4, 0.5)).toBe(3);
  });
});
