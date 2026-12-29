import { describe, expect, it } from "vitest";
import type { AudioFeatures } from "./features";
import { INITIAL_SHAPE_STATE, JAW_GAIN, LIP_SHAPE_GAIN, lipShapeTarget, shapeMouth, type ShapeState } from "./shape";
import { AUDIO_PRESS_MAX, DIP_JAW_MAX, FRICATIVE_WIDTH, MAX_DIP } from "./shape-dip";
import { ROUND_PULL, WIDE_PUSH } from "../face/deform";

const DT = 1 / 60;
const voiced = (open: number, width = 0.63, round = 0.71): AudioFeatures => ({ open, width, round, energy: 1 });
const SILENT: AudioFeatures = { open: 0, width: 0, round: 0, energy: 0 };

function run(input: (t: number) => AudioFeatures, seconds: number, dt = DT, from: ShapeState = INITIAL_SHAPE_STATE) {
  let state = from;
  const frames: { t: number; jaw: number; lipShape: number; wide: number; round: number }[] = [];
  for (let t = dt; t <= seconds + 1e-9; t += dt) {
    const step = shapeMouth(input(t), state, dt);
    state = step.state;
    frames.push({ t, jaw: step.features.open, lipShape: step.lipShape, wide: step.features.width, round: step.features.round });
  }
  return { frames, state };
}

describe("lipShapeTarget", () => {
  it("is near zero for the typical TTS width 0.63 and round 0.71", () => {
    expect(Math.abs(lipShapeTarget(0.63, 0.71))).toBeLessThan(0.05);
  });

  it("spreads for wide sounds, puckers for round ones, and clamps to -0.2..0.15", () => {
    expect(lipShapeTarget(0.81, 0.48)).toBeGreaterThan(0.1);
    expect(lipShapeTarget(0.47, 0.92)).toBeLessThan(-0.05);
    expect(lipShapeTarget(1, 0)).toBe(0.15);
    expect(lipShapeTarget(0, 1)).toBe(-0.2);
  });
});

describe("shapeMouth", () => {
  it("settles a steady open 0.5 at JAW_GAIN x open ^ 1.5", () => {
    const { frames } = run(() => voiced(0.5), 2);
    expect(frames[frames.length - 1]?.jaw).toBeCloseTo(JAW_GAIN * 0.5 ** 1.5, 2);
  });

  it("scales speech into the jaw with an explicit gain: full loudness never passes JAW_GAIN x 1.3", () => {
    expect(JAW_GAIN).toBeGreaterThan(0.5);
    expect(JAW_GAIN).toBeLessThan(0.75);
    const { state } = run(() => voiced(0.2), 2);
    const shout = run(() => voiced(1), 1, DT, state).frames;
    expect(Math.max(...shout.map((f) => f.jaw))).toBeLessThanOrEqual(JAW_GAIN * 1.3 + 1e-9);
    expect(Math.max(...shout.map((f) => f.jaw))).toBeGreaterThan(JAW_GAIN * 1.05);
  });

  it("closes for the first MAX_DIP after speech and never re-opens for the rest of that pause", () => {
    const { state } = run(() => voiced(0.5), 1);
    const after = run(() => SILENT, 0.8, DT, state).frames;
    const settled = after.filter((f) => f.t >= MAX_DIP);
    const start = settled[0]?.jaw ?? 1;
    expect(start).toBeLessThan(DIP_JAW_MAX + 0.01);
    expect(Math.max(...settled.map((f) => f.jaw)) - start).toBeLessThanOrEqual(0.01);
    expect(Math.max(...after.filter((f) => f.t >= 0.6).map((f) => f.jaw))).toBeLessThan(0.05);
  });

  it("still holds the jaw at about 0.14 until 300 ms when the drop does not count as a dip, then releases it", () => {
    // quiet speech at 0.12: an unvoiced 0.045 stays above DIP_RATIO x level, so it is not a dip
    const frames = runSegments([[0.12, 2], [0.045, 0.8]]);
    const after = frames.filter((f) => f.open === 0.045).map((f) => ({ ...f, t: f.t - 2 }));
    after.forEach((f) => expect(f.press).toBe(0));
    after.filter((f) => f.t >= 0.15 && f.t <= 0.3).forEach((f) => expect(f.jaw).toBeGreaterThanOrEqual(0.13));
    expect(Math.max(...after.filter((f) => f.t >= 0.6).map((f) => f.jaw))).toBeLessThan(0.05);
  });

  it("rises faster than it falls (45 ms attack, 110 ms release)", () => {
    const rise = run(() => voiced(1), 0.05).frames;
    expect(rise[rise.length - 1]?.jaw).toBeGreaterThan(0.55 * JAW_GAIN);
    const { state } = run(() => voiced(1), 1);
    // 0.4 stays above DIP_RATIO x level, so this is a plain release, not an audio-only closure
    const fall = run(() => voiced(0.4), 0.05, DT, state).frames;
    expect(fall[fall.length - 1]?.jaw).toBeGreaterThan(0.6 * JAW_GAIN);
  });

  it("boosts the jaw by up to 30% on a stressed syllable after quieter speech", () => {
    const { state } = run(() => voiced(0.3), 2);
    const stressed = run(() => voiced(0.8), 0.15, DT, state).frames;
    const peak = Math.max(...stressed.map((f) => f.jaw));
    expect(peak).toBeGreaterThan(JAW_GAIN * 0.8 ** 1.5 * 1.05);
    expect(peak).toBeLessThanOrEqual(Math.min(1, JAW_GAIN * 0.8 ** 1.5 * 1.3) + 1e-9);
  });

  it("gives a near-zero lip shape for typical speech colour and gates it by the jaw", () => {
    const talking = run(() => voiced(0.5), 2).frames;
    expect(Math.abs(talking[talking.length - 1]?.lipShape ?? 1)).toBeLessThan(0.05);
    const closed = run(() => voiced(0.02, 0.9, 0.3), 2).frames;
    expect(Math.abs(closed[closed.length - 1]?.lipShape ?? 1)).toBeLessThan(0.01);
  });

  it("maps a positive lip shape to mouthWide and a negative one to mouthRound", () => {
    const spread = run(() => voiced(0.8, 0.95, 0.3), 1).frames.at(-1);
    expect(spread?.wide).toBeCloseTo((spread?.lipShape ?? 0) * LIP_SHAPE_GAIN, 10);
    expect(spread?.round).toBe(0);
    const pucker = run(() => voiced(0.8, 0.4, 1), 1).frames.at(-1);
    expect(pucker?.round).toBeCloseTo(-(pucker?.lipShape ?? 0) * LIP_SHAPE_GAIN, 10);
    expect(pucker?.wide).toBe(0);
    expect(spread?.wide ?? 2).toBeLessThanOrEqual(1);
    expect(pucker?.round ?? 2).toBeLessThanOrEqual(1);
  });

  it("keeps the audio-driven corner travel at lipShape x half mouth width for a pucker and 40% of that for a spread", () => {
    expect(LIP_SHAPE_GAIN * WIDE_PUSH).toBeCloseTo(0.2, 10);
    expect(LIP_SHAPE_GAIN * ROUND_PULL).toBeCloseTo(0.5, 10);
  });

  it("behaves the same at 30 fps and 60 fps", () => {
    const at60 = run(() => voiced(0.6), 0.5).frames.at(-1)?.jaw ?? 0;
    const at30 = run(() => voiced(0.6), 0.5, 1 / 30).frames.at(-1)?.jaw ?? 1;
    expect(Math.abs(at60 - at30)).toBeLessThan(0.01);
  });

  it("returns frozen state and never mutates the previous one", () => {
    const prev = Object.freeze({ ...INITIAL_SHAPE_STATE });
    const step = shapeMouth(voiced(0.5), prev, DT);
    expect(prev).toEqual(INITIAL_SHAPE_STATE);
    expect(Object.isFrozen(step.state)).toBe(true);
    expect(Object.isFrozen(step.features)).toBe(true);
    expect(Object.isFrozen(INITIAL_SHAPE_STATE)).toBe(true);
  });

  it("treats a non-finite or negative dt as no time passing", () => {
    const step = shapeMouth(voiced(0.5), INITIAL_SHAPE_STATE, Number.NaN);
    expect(step.features.open).toBe(0);
    expect(step.state.sinceVoiced).toBe(0);
  });
});

type Segment = readonly [open: number, seconds: number, width?: number];

/** Feeds `open` segments (optionally with their own width) back to back at DT and returns every frame with its time. */
function runSegments(segments: readonly Segment[], baseWidth = 0.63, round = 0.71) {
  let state = INITIAL_SHAPE_STATE;
  let t = 0;
  const frames: { t: number; open: number; jaw: number; press: number }[] = [];
  for (const [open, seconds, width = baseWidth] of segments) {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      const step = shapeMouth(voiced(open, width, round), state, DT);
      state = step.state;
      t += DT;
      frames.push({ t, open, jaw: step.features.open, press: step.press });
    }
  }
  return frames;
}

const at = (frames: ReturnType<typeof runSegments>, t: number) => frames.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

describe("shapeMouth speaker normalisation", () => {
  const VOICE_A = [0.62, 0.75] as const;
  const VOICE_B = [0.32, 0.65] as const;

  it("brings a high and a low voice to the same lip shape within 3 s", () => {
    const a = run(() => voiced(0.6, ...VOICE_A), 3).frames.at(-1)?.lipShape ?? 1;
    const b = run(() => voiced(0.6, ...VOICE_B), 3).frames.at(-1)?.lipShape ?? -1;
    expect(Math.abs(a - b)).toBeLessThan(0.01);
  });

  it("still moves the lip shape by more than 0.02 within 0.15 s on a vowel change", () => {
    const { frames, state } = run(() => voiced(0.6, ...VOICE_A), 3);
    const before = frames.at(-1)?.lipShape ?? 0;
    const after = run(() => voiced(0.6, 0.75, VOICE_A[1]), 0.15, DT, state).frames.at(-1)?.lipShape ?? 0;
    expect(after - before).toBeGreaterThan(0.02);
  });
});

describe("shapeMouth audio-only lip closures", () => {
  it("presses and closes the lips on a short dip mid-speech, then lets go", () => {
    const frames = runSegments([[0.6, 0.3], [0.05, 0.06], [0.6, 0.3]]);
    const dip = frames.filter((f) => f.open === 0.05);
    const end = dip.at(-1) ?? frames[0]!;
    const mid = at(frames, (dip[0]!.t + end.t) / 2).press;
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThanOrEqual(0.3);
    expect(end.jaw).toBeLessThan(0.1);
    expect(at(frames, end.t + 0.1).press).toBeLessThan(0.1);
    frames.forEach((f) => expect(f.press).toBeLessThanOrEqual(AUDIO_PRESS_MAX));
  });

  it("does not press on a fricative-like dip but still caps the jaw", () => {
    const frames = runSegments([[0.6, 0.3], [0.05, 0.06, FRICATIVE_WIDTH + 0.1], [0.6, 0.3]]);
    frames.forEach((f) => expect(f.press).toBe(0));
    expect(frames.filter((f) => f.open === 0.05).at(-1)?.jaw).toBeLessThan(0.1);
  });

  it("does not re-open the jaw when the floor after speech stays just above voiced (breath, noise, music)", () => {
    const after = runSegments([[0.6, 0.3], [0.08, 0.6]]).filter((f) => f.open === 0.08);
    const first = after.findIndex((f) => f.jaw < 0.05);
    expect(first).toBeGreaterThanOrEqual(0);
    const closed = after.slice(first);
    expect(Math.max(...closed.map((f) => f.jaw)) - (closed[0]?.jaw ?? 0)).toBeLessThanOrEqual(0.01);
  });

  it.each([0.3, 2])("presses again within 2.5 s when quieter speech follows %s s of loud speech and a pause", (loud) => {
    const QUIET_START = loud + 0.3;
    const quiet = Array.from({ length: 15 }, (): Segment[] => [[0.2, 0.15], [0.05, 0.05]]).flat();
    const frames = runSegments([[0.6, loud], [0, 0.3], ...quiet]);
    const resumed = frames.find((f) => f.t > QUIET_START && f.open === 0.05 && f.press > 0.1);
    expect(resumed).toBeDefined();
    expect((resumed?.t ?? Infinity) - QUIET_START).toBeLessThan(2.5);
  });

  it("does not hold the lips pressed through a long pause", () => {
    const frames = runSegments([[0.6, 0.3], [0.02, 0.4]]);
    expect(at(frames, 0.55).press).toBeLessThan(0.05);
  });

  it("never presses during steady speech", () => {
    runSegments([[0.6, 2]]).forEach((f) => expect(f.press).toBe(0));
  });
});
