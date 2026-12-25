import { describe, expect, it } from "vitest";
import { createGaze, stepGaze, type GazeState } from "./gaze";

const DT = 1 / 120;

interface Trace {
  readonly saccadeTimes: number[];
  readonly aversionRuns: number[];
  readonly maxAbs: number;
  readonly maxSmall: number;
  readonly triggers: number;
}

function simulate(seed: number, seconds: number): Trace {
  let s: GazeState = createGaze(seed);
  const saccadeTimes: number[] = [];
  const aversionRuns: number[] = [];
  let run = 0;
  let maxAbs = 0;
  let maxSmall = 0;
  let triggers = 0;
  let lastAt = s.saccadeAt;
  for (let i = 0; i < seconds / DT; i++) {
    s = stepGaze(s, DT);
    if (s.saccadeAt !== lastAt) {
      saccadeTimes.push(s.saccadeAt);
      lastAt = s.saccadeAt;
    }
    if (s.blinkTrigger) triggers++;
    const mag = Math.max(Math.abs(s.x), Math.abs(s.y));
    maxAbs = Math.max(maxAbs, mag);
    if (mag > 0.15) run++;
    else {
      if (mag > 0 && run === 0) maxSmall = Math.max(maxSmall, mag);
      if (run > 0) aversionRuns.push(run * DT);
      run = 0;
    }
  }
  return { saccadeTimes, aversionRuns, maxAbs, maxSmall, triggers };
}

describe("gaze", () => {
  it("saccades every 0.5-2.4 s and never exceeds 0.9", () => {
    const { saccadeTimes, maxAbs } = simulate(1, 60);
    expect(saccadeTimes.length).toBeGreaterThan(15);
    for (let i = 1; i < saccadeTimes.length; i++) {
      const gap = saccadeTimes[i]! - saccadeTimes[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(0.5 - DT);
      expect(gap).toBeLessThanOrEqual(2.4 + DT);
    }
    expect(maxAbs).toBeLessThanOrEqual(0.9);
  });

  it("keeps ordinary saccades within 0.15 and aversions within 0.6-0.9", () => {
    const { maxSmall, maxAbs } = simulate(4, 300);
    expect(maxSmall).toBeLessThanOrEqual(0.15);
    expect(maxAbs).toBeGreaterThanOrEqual(0.6);
    expect(maxAbs).toBeLessThanOrEqual(0.9);
  });

  it("holds aversions for 0.45-1.2 s", () => {
    const { aversionRuns } = simulate(4, 300);
    expect(aversionRuns.length).toBeGreaterThan(5);
    for (const r of aversionRuns) {
      expect(r).toBeGreaterThanOrEqual(0.45 - 2 * DT);
      expect(r).toBeLessThanOrEqual(1.2 + 2 * DT);
    }
  });

  it("triggers a blink on roughly 35% of aversions", () => {
    const { aversionRuns, triggers } = simulate(11, 1500);
    const ratio = triggers / aversionRuns.length;
    expect(ratio).toBeGreaterThan(0.2);
    expect(ratio).toBeLessThan(0.5);
  });

  it("is deterministic per seed and pure", () => {
    expect(simulate(8, 30)).toEqual(simulate(8, 30));
    const g = createGaze(8);
    expect(stepGaze(g, 1)).toEqual(stepGaze(g, 1));
  });

  it("does not advance for dt 0", () => {
    const g = createGaze(2);
    expect(stepGaze(g, 0)).toEqual(g);
  });
});
