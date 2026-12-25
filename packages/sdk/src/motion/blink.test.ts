import { describe, expect, it } from "vitest";
import { createBlink, stepBlink, type BlinkState } from "./blink";

const DT = 0.001;

function simulate(seed: number, seconds: number, talking: boolean): number[] {
  let s: BlinkState = createBlink(seed, talking);
  const closures: number[] = [];
  let run = 0;
  for (let i = 0; i < seconds / DT; i++) {
    s = stepBlink(s, DT, { talking });
    if (s.lid > 0) run++;
    else if (run > 0) {
      closures.push(run * DT);
      run = 0;
    }
  }
  return closures;
}

describe("blink", () => {
  it("blinks 10-24 times in 60 s of idle with seed 1, each closure 150-240 ms", () => {
    const closures = simulate(1, 60, false);
    expect(closures.length).toBeGreaterThanOrEqual(10);
    expect(closures.length).toBeLessThanOrEqual(24);
    for (const c of closures) {
      expect(c).toBeGreaterThanOrEqual(0.148);
      expect(c).toBeLessThanOrEqual(0.242);
    }
  });

  it("blinks more often while talking", () => {
    let talking = 0;
    let idle = 0;
    for (let seed = 1; seed <= 5; seed++) {
      talking += simulate(seed, 120, true).length;
      idle += simulate(seed, 120, false).length;
    }
    expect(talking).toBeGreaterThan(idle);
  });

  it("keeps lid within 0..1 and reaches full closure", () => {
    let s = createBlink(3, false);
    let max = 0;
    for (let i = 0; i < 20000; i++) {
      s = stepBlink(s, 0.005, { talking: false });
      expect(s.lid).toBeGreaterThanOrEqual(0);
      expect(s.lid).toBeLessThanOrEqual(1);
      max = Math.max(max, s.lid);
    }
    expect(max).toBeGreaterThan(0.95);
  });

  it("blinks immediately on trigger", () => {
    const s0 = createBlink(1, false);
    let s = stepBlink(s0, 0.016, { talking: false, trigger: true });
    for (let i = 0; i < 5; i++) s = stepBlink(s, 0.016, { talking: false });
    expect(s.lid).toBeGreaterThan(0);
  });

  it("ignores trigger while already blinking", () => {
    let s = stepBlink(createBlink(1, false), 0.016, { talking: false, trigger: true });
    s = stepBlink(s, 0.05, { talking: false });
    const mid = stepBlink(s, 0.01, { talking: false, trigger: true });
    const plain = stepBlink(s, 0.01, { talking: false });
    expect(mid).toEqual(plain);
  });

  it("is deterministic per seed and pure", () => {
    const a = createBlink(9, false);
    expect(stepBlink(a, 0.5, { talking: false })).toEqual(stepBlink(a, 0.5, { talking: false }));
    expect(simulate(9, 20, false)).toEqual(simulate(9, 20, false));
  });

  it("does not advance for dt 0", () => {
    const a = createBlink(2, false);
    expect(stepBlink(a, 0, { talking: false })).toEqual(a);
  });
});
