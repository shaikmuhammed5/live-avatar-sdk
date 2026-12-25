const GOLDEN = 0x9e3779b1;

export function createPrng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomAt(seed: number, index: number): number {
  return createPrng((seed | 0) + Math.imul(index, GOLDEN))();
}

export const between = (lo: number, hi: number, u: number): number => lo + (hi - lo) * u;
