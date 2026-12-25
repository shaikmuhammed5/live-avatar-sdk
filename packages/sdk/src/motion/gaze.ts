import { between, randomAt } from "./prng.js";

export interface GazeState {
  readonly seed: number;
  readonly draws: number;
  readonly t: number;
  readonly nextAt: number;
  readonly returnAt: number;
  readonly saccadeAt: number;
  readonly x: number;
  readonly y: number;
  readonly blinkTrigger: boolean;
}

const SACCADE_INTERVAL_S = [0.5, 2.4] as const;
const SACCADE_AMPLITUDE = 0.15;
const AVERSION_CHANCE = 0.2;
const AVERSION_AMPLITUDE = [0.6, 0.9] as const;
const AVERSION_HOLD_S = [0.45, 1.2] as const;
const AVERSION_BLINK_CHANCE = 0.35;
const NO_RETURN = -1;

export function createGaze(seed: number): GazeState {
  return Object.freeze({
    seed,
    draws: 1,
    t: 0,
    nextAt: between(SACCADE_INTERVAL_S[0], SACCADE_INTERVAL_S[1], randomAt(seed, 0)),
    returnAt: NO_RETURN,
    saccadeAt: 0,
    x: 0,
    y: 0,
    blinkTrigger: false,
  });
}

function aversion(s: GazeState, t: number, interval: number): GazeState {
  const r = (k: number): number => randomAt(s.seed, s.draws + k);
  const amplitude = between(AVERSION_AMPLITUDE[0], AVERSION_AMPLITUDE[1], r(2));
  const angle = 2 * Math.PI * r(3);
  const hold = between(AVERSION_HOLD_S[0], AVERSION_HOLD_S[1], r(4));
  return {
    ...s,
    t,
    draws: s.draws + 6,
    saccadeAt: t,
    nextAt: t + Math.max(interval, hold),
    returnAt: t + hold,
    x: amplitude * Math.cos(angle),
    y: amplitude * Math.sin(angle),
    blinkTrigger: r(5) < AVERSION_BLINK_CHANCE,
  };
}

function glance(s: GazeState, t: number, interval: number): GazeState {
  const r = (k: number): number => randomAt(s.seed, s.draws + k);
  return {
    ...s,
    t,
    draws: s.draws + 4,
    saccadeAt: t,
    nextAt: t + interval,
    returnAt: NO_RETURN,
    x: between(-SACCADE_AMPLITUDE, SACCADE_AMPLITUDE, r(2)),
    y: between(-SACCADE_AMPLITUDE, SACCADE_AMPLITUDE, r(3)),
  };
}

export function stepGaze(s: GazeState, dt: number): GazeState {
  const t = dt > 0 ? s.t + dt : s.t;
  if (t >= s.nextAt) {
    const interval = between(SACCADE_INTERVAL_S[0], SACCADE_INTERVAL_S[1], randomAt(s.seed, s.draws));
    const wantsAversion = s.returnAt === NO_RETURN && randomAt(s.seed, s.draws + 1) < AVERSION_CHANCE;
    return Object.freeze((wantsAversion ? aversion : glance)(s, t, interval));
  }
  const returning = s.returnAt !== NO_RETURN && t >= s.returnAt;
  const base = { ...s, t, blinkTrigger: false };
  return Object.freeze(returning ? { ...base, x: 0, y: 0, returnAt: NO_RETURN } : base);
}
