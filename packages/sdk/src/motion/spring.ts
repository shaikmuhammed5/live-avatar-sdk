export interface SpringState {
  readonly x: number;
  readonly v: number;
}

export const SPRING_REST: SpringState = Object.freeze({ x: 0, v: 0 });

const MAX_DT = 1 / 30;

export function stepSpring(
  s: SpringState,
  target: number,
  freqHz: number,
  zeta: number,
  dt: number,
): SpringState {
  if (!(dt > 0)) return s;
  const h = Math.min(dt, MAX_DT);
  const w = 2 * Math.PI * freqHz;
  const v = s.v + (w * w * (target - s.x) - 2 * zeta * w * s.v) * h;
  return Object.freeze({ x: s.x + v * h, v });
}
