import { between, randomAt } from "./prng.js";

export interface BlinkState {
  readonly seed: number;
  readonly draws: number;
  readonly t: number;
  readonly nextAt: number;
  readonly startAt: number;
  readonly duration: number;
  readonly double: boolean;
  readonly second: boolean;
  readonly lid: number;
}

export interface BlinkInput {
  readonly talking: boolean;
  readonly trigger?: boolean;
}

const CLOSURE_S = [0.15, 0.24] as const;
const DOUBLE_CHANCE = 0.15;
const DOUBLE_GAP_S = 0.1;
const TALK_INTERVAL_S = [1.8, 4.6] as const;
const IDLE_INTERVAL_S = [2.5, 6] as const;
const CLOSE_FRACTION = 0.4;
const NOT_BLINKING = -1;

const smooth = (x: number): number => x * x * (3 - 2 * x);

function interval(talking: boolean, u: number): number {
  const [lo, hi] = talking ? TALK_INTERVAL_S : IDLE_INTERVAL_S;
  return between(lo, hi, u);
}

function lidAt(phase: number): number {
  const p = phase < CLOSE_FRACTION ? phase / CLOSE_FRACTION : 1 - (phase - CLOSE_FRACTION) / (1 - CLOSE_FRACTION);
  return smooth(Math.min(1, Math.max(0, p)));
}

export function createBlink(seed: number, talking = false): BlinkState {
  return Object.freeze({
    seed,
    draws: 1,
    t: 0,
    nextAt: interval(talking, randomAt(seed, 0)),
    startAt: NOT_BLINKING,
    duration: 0,
    double: false,
    second: false,
    lid: 0,
  });
}

function begin(s: BlinkState, t: number): BlinkState {
  const duration = between(CLOSURE_S[0], CLOSURE_S[1], randomAt(s.seed, s.draws));
  const double = !s.second && randomAt(s.seed, s.draws + 1) < DOUBLE_CHANCE;
  return { ...s, t, draws: s.draws + 2, startAt: t, duration, double, lid: 0 };
}

function finish(s: BlinkState, t: number, talking: boolean): BlinkState {
  if (s.double) return { ...s, t, startAt: NOT_BLINKING, second: true, nextAt: t + DOUBLE_GAP_S, lid: 0 };
  const nextAt = t + interval(talking, randomAt(s.seed, s.draws));
  return { ...s, t, draws: s.draws + 1, startAt: NOT_BLINKING, second: false, nextAt, lid: 0 };
}

export function stepBlink(s: BlinkState, dt: number, input: BlinkInput): BlinkState {
  const t = dt > 0 ? s.t + dt : s.t;
  if (s.startAt === NOT_BLINKING) {
    const due = t >= s.nextAt || input.trigger === true;
    return Object.freeze(due ? begin(s, t) : { ...s, t });
  }
  const phase = (t - s.startAt) / s.duration;
  if (phase >= 1) return Object.freeze(finish(s, t, input.talking));
  return Object.freeze({ ...s, t, lid: lidAt(phase) });
}
