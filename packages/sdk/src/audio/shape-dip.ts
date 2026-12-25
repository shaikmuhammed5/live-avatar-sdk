import type { AudioFeatures } from "./features.js";

/** Seconds for the speaking-level follower of voiced `open`; frozen during a short dip. */
export const LEVEL_TAU = 0.3;
/**
 * Seconds for the slow followers: the speaker means of width and round, and the speaking level once a dip has become
 * a pause, so a quieter voice after a pause is not held in the dip for good.
 */
export const NORM_TAU = 1.5;
/** A frame dips when its `open` falls below this fraction of the speaking level. */
export const DIP_RATIO = 0.35;
/** A dip longer than this is a pause, not a stop consonant. */
export const MAX_DIP = 0.12;
/** A dip only starts this soon after the last voiced frame. */
export const RECENT_VOICE = 0.15;
/** Peak lip press from an audio-only closure. */
export const AUDIO_PRESS_MAX = 0.3;
export const PRESS_RISE_TAU = 0.02;
export const PRESS_FALL_TAU = 0.04;
/** Jaw target cap during a short dip. */
export const DIP_JAW_MAX = 0.06;
/** Jaw closing tau during a short dip; the normal 110 ms release is too slow to close within MAX_DIP. */
export const DIP_JAW_TAU = 0.02;
/**
 * A dip frame whose spectral width ratio is above this is fricative-like (s, f, th: energy mostly above 1.2 kHz)
 * and gets no press. Typical voiced speech sits near 0.63 and wide vowels near 0.81.
 */
export const FRICATIVE_WIDTH = 0.85;

export interface DipState {
  readonly level: number;
  readonly dip: number;
  readonly press: number;
}

export interface DipStep extends DipState {
  /** True during a short dip: the jaw target is capped at DIP_JAW_MAX. */
  readonly closing: boolean;
  /** True once a dip has outlasted MAX_DIP: the lips stay closed, with no parted-lip hold. */
  readonly paused: boolean;
}

const tauGain = (tau: number, dt: number): number => 1 - Math.exp(-dt / tau);

/**
 * Audio-only lip closures: an energy dip soon after voiced speech presses the lips for up to MAX_DIP unless it is
 * fricative-like; a longer dip is a pause: the press fades, the lips stay closed and the level slowly follows the
 * current loudness.
 */
export function nextDip(f: AudioFeatures, voiced: boolean, sinceVoiced: number, prev: DipState, dt: number): DipStep {
  const { open } = f;
  const wasDipping = Number.isFinite(prev.dip);
  const dipping = open < DIP_RATIO * prev.level && (sinceVoiced < RECENT_VOICE || wasDipping);
  const dip = dipping ? (wasDipping ? prev.dip + dt : 0) : Infinity;
  const closing = dip < MAX_DIP;
  const paused = Number.isFinite(dip) && !closing;
  const target = closing && f.width <= FRICATIVE_WIDTH ? AUDIO_PRESS_MAX : 0;
  const press = prev.press + (target - prev.press) * tauGain(target > prev.press ? PRESS_RISE_TAU : PRESS_FALL_TAU, dt);
  const levelTau = paused ? NORM_TAU : voiced && !dipping ? LEVEL_TAU : Infinity;
  const level = prev.level + (open - prev.level) * tauGain(levelTau, dt);
  return { level, dip, press, closing, paused };
}
