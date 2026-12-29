import type { AudioFeatures } from "./features.js";
import { DIP_JAW_MAX, DIP_JAW_TAU, NORM_TAU, nextDip } from "./shape-dip.js";

/** Per-avatar shaping state between the raw audio features and the face. */
export interface ShapeState {
  readonly fast: number;
  readonly slow: number;
  readonly jaw: number;
  readonly shape: number;
  readonly sinceVoiced: number;
  /** Speaker means of the spectral width and round ratios, followed on voiced frames only. */
  readonly widthMean: number;
  readonly roundMean: number;
  /** Speaking level: a follower of voiced `open`. */
  readonly level: number;
  /** Seconds spent in the current energy dip; Infinity outside one. */
  readonly dip: number;
  /** Audio-only lip press, 0..AUDIO_PRESS_MAX. */
  readonly press: number;
}

/** lipShape x LIP_SHAPE_GAIN is the mouthWide (spread) or mouthRound (pucker) weight; a pucker moves the corners lipShape x half mouth width, a spread 40% of that. */
export const LIP_SHAPE_GAIN = 2.5;
/**
 * Speech-to-jaw gain, one value for every avatar, stylized and photoreal alike. `open` is normalised loudness (0..1);
 * conversational peaks land near jawOpen 0.55 and full-scale stressed speech tops out at JAW_GAIN x 1.3, so the jawOpen
 * range above that is left to explicit params.
 */
export const JAW_GAIN = 0.7;

const REFERENCE_FPS = 60;
const MAX_DT = 0.1;
const FAST_K = 0.5;
const SLOW_K = 0.04;
const ACCENT_GAIN = 2.4;
const ACCENT_OFFSET = 0.18;
const ACCENT_BOOST = 0.3;
const JAW_POWER = 1.5;
const VOICED_OPEN = 0.05;
const HOLD_JAW = 0.14;
const HOLD_SECONDS = 0.32;
const JAW_RISE_TAU = 0.045;
const JAW_FALL_TAU = 0.11;
const SHAPE_TAU = 0.045;
const NEUTRAL_BAND = 0.5;
const WIDTH_REF = 0.45;
const WIDTH_GAIN = 0.24;
const ROUND_REF = 0.7;
const ROUND_GAIN = 0.4;
const SHAPE_RANGE = [-0.2, 0.15] as const;
const SHAPE_JAW_GATE = [0.04, 0.3] as const;
const JAW_NARROW = 0.06;

export const INITIAL_SHAPE_STATE: ShapeState = Object.freeze({
  fast: 0,
  slow: 0,
  jaw: 0,
  shape: 0,
  sinceVoiced: Infinity,
  widthMean: WIDTH_REF,
  roundMean: ROUND_REF,
  level: 0,
  dip: Infinity,
  press: 0,
});

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Per-frame follower gain k at 60 fps, converted to the same response at any dt. */
const frameGain = (k: number, dt: number): number => 1 - (1 - k) ** (dt * REFERENCE_FPS);
const tauGain = (tau: number, dt: number): number => 1 - Math.exp(-dt / tau);

/** Spread (+) or pucker (-) target from the spectral width and round ratios. */
export function lipShapeTarget(width: number, round: number): number {
  return clamp(WIDTH_GAIN * (width - WIDTH_REF) - ROUND_GAIN * (round - ROUND_REF), SHAPE_RANGE[0], SHAPE_RANGE[1]);
}

interface JawGate {
  readonly closing: boolean;
  readonly paused: boolean;
}

function nextJaw(open: number, gate: JawGate, prev: ShapeState, dt: number): Pick<ShapeState, "fast" | "slow" | "jaw" | "sinceVoiced"> {
  const { closing, paused } = gate;
  const fast = prev.fast + (open - prev.fast) * frameGain(FAST_K, dt);
  const slow = prev.slow + (open - prev.slow) * frameGain(SLOW_K, dt);
  const accent = Math.min(1, ACCENT_GAIN * Math.max(0, fast - slow - ACCENT_OFFSET));
  const sinceVoiced = open > VOICED_OPEN ? 0 : prev.sinceVoiced + dt;
  const hold = sinceVoiced < HOLD_SECONDS && !paused ? HOLD_JAW : 0;
  const speech = Math.max(Math.min(1, JAW_GAIN * open ** JAW_POWER * (1 + ACCENT_BOOST * accent)), hold);
  const target = closing ? Math.min(speech, DIP_JAW_MAX) : speech;
  const tau = target > prev.jaw ? JAW_RISE_TAU : closing ? DIP_JAW_TAU : JAW_FALL_TAU;
  const jaw = prev.jaw + (target - prev.jaw) * tauGain(tau, dt);
  return { fast, slow, jaw, sinceVoiced };
}

/** Lip shape target with the speaker's mean colour taken out, so low and high voices move the lips alike. */
function nextShapeTarget(f: AudioFeatures, voiced: boolean, prev: ShapeState, dt: number) {
  if (!voiced) return { target: lipShapeTarget(NEUTRAL_BAND, NEUTRAL_BAND), widthMean: prev.widthMean, roundMean: prev.roundMean };
  const k = tauGain(NORM_TAU, dt);
  const widthMean = prev.widthMean + (f.width - prev.widthMean) * k;
  const roundMean = prev.roundMean + (f.round - prev.roundMean) * k;
  return { target: lipShapeTarget(WIDTH_REF + (f.width - widthMean), ROUND_REF + (f.round - roundMean)), widthMean, roundMean };
}

/**
 * Turns raw audio features into face-ready ones: `open` becomes the shaped jaw (JAW_GAIN, power curve, stress accent,
 * 320 ms hold unless a dip became a pause, 45/110 ms attack/release), `width`/`round` become jaw-gated, speaker-normalised mouthWide/mouthRound
 * weights, and short energy dips mid-speech become an audio-only lip `press`.
 */
export function shapeMouth(
  f: AudioFeatures,
  prev: ShapeState,
  rawDt: number,
): { readonly features: AudioFeatures; readonly lipShape: number; readonly press: number; readonly state: ShapeState } {
  const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, MAX_DT) : 0;
  const voiced = f.open > VOICED_OPEN;
  const { closing, paused, ...dipStep } = nextDip(f, voiced, prev.sinceVoiced, prev, dt);
  const jawStep = nextJaw(f.open, { closing, paused }, prev, dt);
  const { target, widthMean, roundMean } = nextShapeTarget(f, voiced, prev, dt);
  const shape = prev.shape + (target - prev.shape) * tauGain(SHAPE_TAU, dt);
  const lipShape = Math.max(SHAPE_RANGE[0], smoothstep(SHAPE_JAW_GATE[0], SHAPE_JAW_GATE[1], jawStep.jaw) * shape - JAW_NARROW * jawStep.jaw);
  const features: AudioFeatures = Object.freeze({
    open: jawStep.jaw,
    width: Math.max(0, lipShape) * LIP_SHAPE_GAIN,
    round: Math.max(0, -lipShape) * LIP_SHAPE_GAIN,
    energy: f.energy,
  });
  const state: ShapeState = Object.freeze({ ...jawStep, shape, widthMean, roundMean, ...dipStep });
  return Object.freeze({ features, lipShape, press: dipStep.press, state });
}
