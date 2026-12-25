import { describe, expect, it } from "vitest";
import { SPRING_REST, stepSpring, type SpringState } from "./spring";

function run(zeta: number, seconds: number, dt = 1 / 60): SpringState[] {
  const out: SpringState[] = [];
  let s: SpringState = SPRING_REST;
  for (let t = 0; t < seconds; t += dt) {
    s = stepSpring(s, 1, 2, zeta, dt);
    out.push(s);
  }
  return out;
}

describe("stepSpring", () => {
  it("settles within 2% after 2 s when critically damped, never overshooting", () => {
    const states = run(1, 2.05);
    expect(Math.abs(states[states.length - 1]!.x - 1)).toBeLessThan(0.02);
    expect(Math.max(...states.map((s) => s.x))).toBeLessThanOrEqual(1);
  });

  it("overshoots when underdamped (zeta 0.55)", () => {
    expect(Math.max(...run(0.55, 2).map((s) => s.x))).toBeGreaterThan(1.05);
  });

  it("clamps dt to 1/30", () => {
    const big = stepSpring(SPRING_REST, 1, 2, 1, 5);
    const clamped = stepSpring(SPRING_REST, 1, 2, 1, 1 / 30);
    expect(big).toEqual(clamped);
  });

  it("does not advance for dt <= 0 or non-finite", () => {
    const s: SpringState = { x: 0.3, v: 0.2 };
    expect(stepSpring(s, 1, 2, 1, 0)).toBe(s);
    expect(stepSpring(s, 1, 2, 1, -1)).toBe(s);
    expect(stepSpring(s, 1, 2, 1, Number.NaN)).toBe(s);
  });

  it("does not mutate its input", () => {
    const s: SpringState = Object.freeze({ x: 0, v: 0 });
    expect(() => stepSpring(s, 1, 2, 1, 1 / 60)).not.toThrow();
  });
});
