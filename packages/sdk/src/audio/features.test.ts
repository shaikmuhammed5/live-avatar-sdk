import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUDIO_TUNING,
  INITIAL_FEATURE_STATE,
  computeFeatures,
  resolveAudioTuning,
  type AudioTuning,
  type FeatureState,
} from "./features";
import { INITIAL_SHAPE_STATE, shapeMouth } from "./shape";

const FRAME = 1024;
const BINS = 512;
const SAMPLE_RATE = 48000;

function sine(hz: number, amplitude: number): Float32Array {
  const out = new Float32Array(FRAME);
  for (let n = 0; n < FRAME; n++) out[n] = amplitude * Math.sin((2 * Math.PI * hz * n) / SAMPLE_RATE);
  return out;
}

function spike(hz: number): Uint8Array {
  const out = new Uint8Array(BINS);
  out[Math.round((hz * 2 * BINS) / SAMPLE_RATE)] = 255;
  return out;
}

function constant(value: number): Float32Array {
  return new Float32Array(FRAME).fill(value);
}

const silentTime = new Float32Array(FRAME);
const fullScaleTarget = (t: AudioTuning): number => Math.min(1, (1 - t.gate) / t.range) ** t.curve;
const HOP = SAMPLE_RATE / 60;

/** Runs computeFeatures then the per-avatar shapeMouth stage on 60 fps analyser windows; returns the face jaw per frame. */
function simulateJaw(signal: (t: number) => number, seconds: number): number[] {
  const jaws: number[] = [];
  const time = new Float32Array(FRAME);
  let state: FeatureState = INITIAL_FEATURE_STATE;
  let shape = INITIAL_SHAPE_STATE;
  for (let end = FRAME; end < seconds * SAMPLE_RATE; end += HOP) {
    for (let n = 0; n < FRAME; n++) time[n] = signal((end - FRAME + n) / SAMPLE_RATE);
    const next = computeFeatures(time, silentFreq, SAMPLE_RATE, state);
    state = next.state;
    const shaped = shapeMouth(next.features, shape, 1 / 60);
    shape = shaped.state;
    jaws.push(shaped.features.open);
  }
  return jaws;
}

/** A 180 Hz sawtooth test tone, gain 0.5 + 0.5 sin(4 Hz), as seen by the analyser (before the output gain). */
const testTone = (t: number): number => (2 * ((t * 180) % 1) - 1) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t));

const SYLLABLE_LEVELS = [1, 0.7, 0.85, 0.5, 0.9, 0.6, 0.8, 0.45, 0.95, 0.65, 0, 0.75, 0.55, 0.9, 0.7];
const SYLLABLE_SECONDS = 0.22;

/** Voiced speech stand-in: 140 Hz harmonics under sin^2 syllable envelopes at varied levels, with one pause. */
function speechLike(t: number): number {
  const k = Math.floor(t / SYLLABLE_SECONDS);
  const level = SYLLABLE_LEVELS[k % SYLLABLE_LEVELS.length] ?? 0;
  const phase = (t % SYLLABLE_SECONDS) / SYLLABLE_SECONDS;
  const voice = Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t) + 0.3 * Math.sin(2 * Math.PI * 420 * t);
  return 0.3 * level * Math.sin(Math.PI * phase) ** 2 * voice;
}

function syllablePeaks(values: readonly number[], fromSecond: number): number[] {
  const perSyllable = (SYLLABLE_SECONDS * SAMPLE_RATE) / HOP;
  const peaks: number[] = [];
  for (let start = Math.ceil(fromSecond * 60); start + perSyllable <= values.length; start += perSyllable) {
    peaks.push(Math.max(...values.slice(Math.round(start), Math.round(start + perSyllable))));
  }
  return peaks.filter((p) => p > 0.05).sort((a, b) => a - b);
}
const silentFreq = new Uint8Array(BINS);

describe("computeFeatures", () => {
  it("drives a 4 Hz modulated test tone to a face jaw peak of 0.52 to 0.64", () => {
    const peak = Math.max(...simulateJaw(testTone, 6).slice(120));
    expect(peak).toBeGreaterThanOrEqual(0.52);
    expect(peak).toBeLessThanOrEqual(0.64);
  });

  it("drives speech-like syllables to a median jaw peak of 0.4 to 0.64 and a top of 0.52 to 0.7", () => {
    const peaks = syllablePeaks(simulateJaw(speechLike, 8), 1);
    const median = peaks[Math.floor(peaks.length / 2)] ?? 0;
    const top = peaks[peaks.length - 1] ?? 0;
    expect(median).toBeGreaterThanOrEqual(0.4);
    expect(median).toBeLessThanOrEqual(0.64);
    expect(top).toBeGreaterThanOrEqual(0.52);
    expect(top).toBeLessThanOrEqual(0.7);
  });

  it("normalises loudness over the full 0 to 1 range: a steady tone at its own peak opens fully", () => {
    let state: FeatureState = INITIAL_FEATURE_STATE;
    let open = 0;
    for (let i = 0; i < 30; i++) {
      const next = computeFeatures(sine(300, 0.5), spike(300), SAMPLE_RATE, state);
      state = next.state;
      open = next.features.open;
    }
    expect(open).toBeGreaterThan(0.99);
  });

  it("silence gives open 0, width 0, round 0", () => {
    const { features } = computeFeatures(silentTime, silentFreq, SAMPLE_RATE, INITIAL_FEATURE_STATE);
    expect(features.open).toBe(0);
    expect(features.width).toBe(0);
    expect(features.round).toBe(0);
    expect(features.energy).toBe(0);
  });

  it("DC offset only (time all 0.001) after 200 frames of loud speech keeps open below 0.05", () => {
    const loudTime = sine(300, 0.5);
    const loudFreq = spike(300);
    let state: FeatureState = INITIAL_FEATURE_STATE;
    for (let i = 0; i < 200; i++) state = computeFeatures(loudTime, loudFreq, SAMPLE_RATE, state).state;
    expect(state.peak).toBeGreaterThan(0.3);

    let last = computeFeatures(constant(0.001), silentFreq, SAMPLE_RATE, state);
    // gate zeroes the target, so the first DC frame is pure release from prev.open
    expect(Math.abs(last.features.open - state.open * (1 - DEFAULT_AUDIO_TUNING.release))).toBeLessThan(1e-9);
    for (let i = 0; i < 9; i++) last = computeFeatures(constant(0.001), silentFreq, SAMPLE_RATE, last.state);
    expect(last.features.open).toBeLessThan(0.05);
  });

  it("fresh-state tiny rms frame gives finite features with open 0", () => {
    const { features } = computeFeatures(constant(0.001), silentFreq, SAMPLE_RATE, INITIAL_FEATURE_STATE);
    for (const value of Object.values(features)) expect(Number.isFinite(value)).toBe(true);
    expect(features.open).toBe(0);
  });

  it("applies the 1.6 round and 1.4 width gains to a mixed spectrum", () => {
    const freq = new Uint8Array(BINS);
    freq[Math.round((300 * 2 * BINS) / SAMPLE_RATE)] = 200;
    freq[Math.round((3000 * 2 * BINS) / SAMPLE_RATE)] = 200;
    const { features } = computeFeatures(sine(300, 0.5), freq, SAMPLE_RATE, INITIAL_FEATURE_STATE);
    expect(features.round).toBeCloseTo(0.8, 10);
    expect(features.width).toBeCloseTo(0.7, 10);
  });

  it("loud 300 Hz sine: round > width", () => {
    const { features } = computeFeatures(sine(300, 0.5), spike(300), SAMPLE_RATE, INITIAL_FEATURE_STATE);
    expect(features.round).toBeGreaterThan(features.width);
  });

  it("loud 3 kHz sine: width > round", () => {
    const { features } = computeFeatures(sine(3000, 0.5), spike(3000), SAMPLE_RATE, INITIAL_FEATURE_STATE);
    expect(features.width).toBeGreaterThan(features.round);
  });

  it("attack faster than release: one loud frame from 0 gives 0.6 x target, one silent frame from 1 gives 0.6", () => {
    const loud = computeFeatures(sine(300, 0.5), spike(300), SAMPLE_RATE, INITIAL_FEATURE_STATE);
    // first loud frame: peak equals rms, so the target is the full-scale level ((1 - gate) / range) ^ curve
    expect(loud.features.open).toBeCloseTo(DEFAULT_AUDIO_TUNING.attack * fullScaleTarget(DEFAULT_AUDIO_TUNING), 10);

    const silent = computeFeatures(silentTime, silentFreq, SAMPLE_RATE, { peak: 0.5, open: 1 });
    expect(silent.features.open).toBeCloseTo(1 - DEFAULT_AUDIO_TUNING.release, 10);
    expect(silent.features.open).toBeCloseTo(0.6, 10);
  });

  it("returns new state objects, never mutates prev", () => {
    const prev: FeatureState = Object.freeze({ peak: 0.3, open: 0.4 });
    const result = computeFeatures(sine(300, 0.5), spike(300), SAMPLE_RATE, prev);
    expect(prev).toEqual({ peak: 0.3, open: 0.4 });
    expect(result.state).not.toBe(prev);
    expect(Object.isFrozen(result.state)).toBe(true);
    expect(Object.isFrozen(result.features)).toBe(true);
  });

  it("exposes frozen defaults", () => {
    expect(Object.isFrozen(DEFAULT_AUDIO_TUNING)).toBe(true);
    expect(Object.isFrozen(INITIAL_FEATURE_STATE)).toBe(true);
    expect(DEFAULT_AUDIO_TUNING).toEqual({
      attack: 0.6,
      release: 0.4,
      gate: 0.2,
      range: 0.8,
      curve: 0.85,
      peakDecay: 0.996,
      peakFloor: 0.02,
    });
  });

  it("ignores bins outside the three bands", () => {
    const out = new Uint8Array(BINS);
    out[0] = 255; // 0 Hz
    out[BINS - 1] = 255; // ~24 kHz
    const { features } = computeFeatures(sine(300, 0.5), out, SAMPLE_RATE, INITIAL_FEATURE_STATE);
    expect(features.round).toBe(0);
    expect(features.width).toBe(0);
  });

  it("uses custom tuning when supplied", () => {
    const tuning = { ...DEFAULT_AUDIO_TUNING, attack: 1, range: 0.5 };
    const { features } = computeFeatures(sine(300, 0.5), spike(300), SAMPLE_RATE, INITIAL_FEATURE_STATE, tuning);
    expect(features.open).toBeCloseTo(1, 10);
  });
});

describe("resolveAudioTuning", () => {
  it("returns the defaults for undefined and deep-merges a partial over them", () => {
    expect(resolveAudioTuning(undefined)).toEqual(DEFAULT_AUDIO_TUNING);
    const out = resolveAudioTuning({ attack: 0.9 });
    expect(out).toEqual({ ...DEFAULT_AUDIO_TUNING, attack: 0.9 });
    expect(Object.isFrozen(out)).toBe(true);
  });

  it.each([
    ["a non-finite field", { gate: Number.NaN }],
    ["an infinite field", { curve: Number.POSITIVE_INFINITY }],
    ["a non-number field", { attack: "fast" }],
    ["range 0", { range: 0 }],
    ["peakFloor 0", { peakFloor: 0 }],
    ["peakDecay 0", { peakDecay: 0 }],
    ["peakDecay above 1", { peakDecay: 1.01 }],
    ["a non-object", 3],
  ])("throws INVALID_INPUT for %s", (_name, audio) => {
    expect(() => resolveAudioTuning(audio as never)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("accepts peakDecay exactly 1", () => {
    expect(resolveAudioTuning({ peakDecay: 1 }).peakDecay).toBe(1);
  });
});
