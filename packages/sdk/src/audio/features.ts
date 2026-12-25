import { AvatarError } from "../core/errors.js";

export interface AudioFeatures {
  readonly open: number;
  readonly width: number;
  readonly round: number;
  readonly energy: number;
}

export interface FeatureState {
  readonly peak: number;
  readonly open: number;
}

export interface AudioTuning {
  readonly attack: number;
  readonly release: number;
  readonly gate: number;
  readonly range: number;
  readonly curve: number;
  readonly peakDecay: number;
  readonly peakFloor: number;
}

export const DEFAULT_AUDIO_TUNING: AudioTuning = Object.freeze({
  attack: 0.6,
  release: 0.4,
  gate: 0.2,
  range: 0.8,
  curve: 0.85,
  peakDecay: 0.996,
  peakFloor: 0.02,
});

const TUNING_KEYS = Object.keys(DEFAULT_AUDIO_TUNING) as readonly (keyof AudioTuning)[];

const badTuning = (message: string): AvatarError => new AvatarError("INVALID_INPUT", `behavior.audio: ${message}`);

/** Merges a partial tuning over the defaults; every field must be finite, range and peakFloor above 0, peakDecay in (0, 1]. */
export function resolveAudioTuning(partial: Partial<AudioTuning> | undefined): AudioTuning {
  if (partial === undefined) return DEFAULT_AUDIO_TUNING;
  if (typeof partial !== "object" || partial === null) throw badTuning("must be an object");
  const merged: AudioTuning = { ...DEFAULT_AUDIO_TUNING, ...partial };
  const bad = TUNING_KEYS.find((key) => typeof merged[key] !== "number" || !Number.isFinite(merged[key]));
  if (bad !== undefined) throw badTuning(`${bad} must be a finite number`);
  if (!(merged.range > 0) || !(merged.peakFloor > 0)) throw badTuning("range and peakFloor must be above 0");
  if (!(merged.peakDecay > 0 && merged.peakDecay <= 1)) throw badTuning("peakDecay must be in (0, 1]");
  return Object.freeze(merged);
}

export const INITIAL_FEATURE_STATE: FeatureState = Object.freeze({ peak: 0, open: 0 });

const LOW_BAND_HZ = [150, 1200] as const;
const MID_BAND_HZ = [1200, 4300] as const;
const HIGH_BAND_HZ = [4300, 10000] as const;
const ROUND_GAIN = 1.6;
const WIDTH_GAIN = 1.4;

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

function rootMeanSquare(time: Float32Array): number {
  if (time.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < time.length; i++) sum += time[i]! * time[i]!;
  return Math.sqrt(sum / time.length);
}

function bandSums(freq: Uint8Array, sampleRate: number): { low: number; mid: number; high: number } {
  const hzPerBin = sampleRate / (2 * freq.length);
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = 0; i < freq.length; i++) {
    const hz = i * hzPerBin;
    const magnitude = freq[i]!;
    if (hz >= LOW_BAND_HZ[0] && hz < LOW_BAND_HZ[1]) low += magnitude;
    else if (hz >= MID_BAND_HZ[0] && hz < MID_BAND_HZ[1]) mid += magnitude;
    else if (hz >= HIGH_BAND_HZ[0] && hz < HIGH_BAND_HZ[1]) high += magnitude;
  }
  return { low, mid, high };
}

function spectralShape(freq: Uint8Array, sampleRate: number): { round: number; width: number } {
  const { low, mid, high } = bandSums(freq, sampleRate);
  const total = low + mid + high;
  if (total === 0) return { round: 0, width: 0 };
  return {
    round: clamp01((low / total) * ROUND_GAIN),
    width: clamp01(((mid + high) / total) * WIDTH_GAIN),
  };
}

export function computeFeatures(
  time: Float32Array,
  freq: Uint8Array,
  sampleRate: number,
  prev: FeatureState,
  tuning: AudioTuning = DEFAULT_AUDIO_TUNING,
): { features: AudioFeatures; state: FeatureState } {
  const rms = rootMeanSquare(time);
  const peak = Math.max(rms, tuning.peakDecay * prev.peak, tuning.peakFloor);
  const level = clamp01((rms - tuning.gate * peak) / (tuning.range * peak));
  const target = Math.pow(level, tuning.curve);
  const open = prev.open + (target - prev.open) * (target > prev.open ? tuning.attack : tuning.release);
  const { round, width } = spectralShape(freq, sampleRate);
  const features: AudioFeatures = Object.freeze({ open, width, round, energy: clamp01(rms / peak) });
  const state: FeatureState = Object.freeze({ peak, open });
  return { features, state };
}
