import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIO_TUNING, type AudioFeatures } from "../audio/features";
import type { FaceParams } from "../face/params";
import type { MouthParams } from "../visemes/types";
import {
  DEFAULT_BEHAVIOR,
  createBehavior,
  resolveBehavior,
  stepBehavior,
  type Behavior,
  type BehaviorOptions,
} from "./behavior";
import type { ConversationState } from "./state";

const DT = 1 / 60;
const SILENT: AudioFeatures = { open: 0, width: 0, round: 0, energy: 0 };
const NO_MOUTH: MouthParams = { jawOpen: 0, mouthWide: 0, mouthRound: 0, lipPress: 0, tongueUp: 0 };
const DEG4 = (4 * Math.PI) / 180;

interface Frame {
  readonly open?: number;
  readonly micRms?: number;
  readonly mouth?: MouthParams;
  readonly forced?: ConversationState;
}

function advance(b: Behavior, frame: number, f: Frame = {}): ReturnType<typeof stepBehavior> {
  return stepBehavior(b, {
    dt: DT,
    now: frame * DT * 1000,
    speech: { ...SILENT, open: f.open ?? 0 },
    micRms: f.micRms ?? 0,
    mouth: f.mouth ?? NO_MOUTH,
    forced: f.forced,
  });
}

function run(opts: BehaviorOptions, frames: number, at: (i: number) => Frame = () => ({})): FaceParams[] {
  let b = createBehavior(opts);
  const out: FaceParams[] = [];
  for (let i = 0; i < frames; i++) {
    const r = advance(b, i, at(i));
    b = r.behavior;
    out.push(r.params);
  }
  return out;
}

const withSeed = (seed: number, over: Partial<BehaviorOptions> = {}): BehaviorOptions => ({
  ...DEFAULT_BEHAVIOR,
  seed,
  ...over,
});

const mixedInput = (i: number): Frame => ({
  open: i % 300 < 120 ? 0.5 : 0,
  micRms: i % 700 > 400 ? 0.05 : 0,
});

describe("DEFAULT_BEHAVIOR", () => {
  it("has documented defaults", () => {
    expect(DEFAULT_BEHAVIOR).toMatchObject({ blink: true, gaze: true, nodStrength: 1, idleMotion: true });
    expect(DEFAULT_BEHAVIOR.audio).toEqual(DEFAULT_AUDIO_TUNING);
  });
});

describe("stepBehavior", () => {
  it("produces identical params sequences for the same seed and inputs", () => {
    expect(run(withSeed(5), 1800, mixedInput)).toEqual(run(withSeed(5), 1800, mixedInput));
  });

  it("differs across seeds", () => {
    expect(run(withSeed(5), 1800, mixedInput)).not.toEqual(run(withSeed(6), 1800, mixedInput));
  });

  it("never lets headTilt exceed 4 degrees", () => {
    const frames = run(withSeed(2), 7200, mixedInput);
    const peak = Math.max(...frames.map((p) => Math.abs(p.headTilt)));
    expect(peak).toBeLessThanOrEqual(DEG4);
    expect(peak).toBeGreaterThan(0.005);
  });

  it("keeps lids at 0 when blink is false", () => {
    const frames = run(withSeed(1, { blink: false }), 3600);
    expect(frames.every((p) => p.lidCloseR === 0 && p.lidCloseL === 0)).toBe(true);
  });

  it("blinks both lids together when blink is true", () => {
    const frames = run(withSeed(1), 3600);
    expect(frames.some((p) => p.lidCloseR > 0.9)).toBe(true);
    expect(frames.every((p) => p.lidCloseR === p.lidCloseL)).toBe(true);
  });

  it("keeps gaze at 0 when gaze is false and moves it otherwise", () => {
    expect(run(withSeed(1, { gaze: false }), 3600).every((p) => p.gazeX === 0 && p.gazeY === 0)).toBe(true);
    expect(run(withSeed(1), 3600).some((p) => p.gazeX !== 0 || p.gazeY !== 0)).toBe(true);
  });

  it("keeps tilt and lean at 0 when idleMotion is false", () => {
    const frames = run(withSeed(1, { idleMotion: false }), 3600, () => ({ open: 0.5 }));
    expect(frames.every((p) => p.headTilt === 0 && p.headLean === 0)).toBe(true);
  });

  it("settles lean at 0.3 talking, 0.6 listening, 0 idle", () => {
    const talking = run(withSeed(1), 600, () => ({ open: 0.5 })).at(-1)!;
    const listening = run(withSeed(1), 600, () => ({ micRms: 0.05 })).at(-1)!;
    const idle = run(withSeed(1), 600).at(-1)!;
    expect(talking.headLean).toBeCloseTo(0.3, 1);
    expect(listening.headLean).toBeCloseTo(0.6, 1);
    expect(idle.headLean).toBeCloseTo(0, 2);
  });

  it("copies mouth fields from input and keeps smile at 0", () => {
    const mouth: MouthParams = { jawOpen: 0.4, mouthWide: 0.3, mouthRound: 0.2, lipPress: 0.1, tongueUp: 0.5 };
    const p = run(withSeed(1), 3, () => ({ mouth }))[2]!;
    expect(p).toMatchObject(mouth);
    expect(p.smile).toBe(0);
  });

  it("reports the conversation state and honours forced", () => {
    const b = createBehavior(withSeed(1));
    expect(advance(b, 0, { open: 0.5 }).state).toBe("talking");
    expect(advance(b, 0, { micRms: 0.05 }).state).toBe("listening");
    expect(advance(b, 0).state).toBe("idle");
    expect(advance(b, 0, { open: 0.5, forced: "idle" }).state).toBe("idle");
  });

  it("nods and raises brows (up to 0.3) on speech onset, then decays", () => {
    const frames = run(withSeed(1, { gaze: false, idleMotion: false }), 240, (i) => ({
      open: i >= 30 ? 0.6 : 0,
    }));
    expect(Math.max(...frames.map((p) => Math.abs(p.headNod)))).toBeGreaterThan(0.01);
    const brow = frames.map((p) => p.brow);
    expect(Math.max(...brow)).toBeGreaterThan(0.2);
    expect(Math.max(...brow)).toBeLessThanOrEqual(0.3);
    expect(brow.at(-1)!).toBeLessThan(0.02);
  });

  it("does not nod on onset when nodStrength is 0", () => {
    const frames = run(withSeed(1, { nodStrength: 0 }), 600, (i) => ({ open: i >= 30 ? 0.6 : 0 }));
    expect(frames.every((p) => p.headNod === 0 && p.brow === 0)).toBe(true);
  });

  it("nods periodically while listening", () => {
    const frames = run(withSeed(3, { idleMotion: false }), 60 * 20, () => ({ micRms: 0.05 }));
    const quiet = frames.filter((_, i) => i > 60 * 4);
    expect(Math.max(...quiet.map((p) => Math.abs(p.headNod)))).toBeGreaterThan(0.01);
    expect(Math.max(...frames.map((p) => p.brow))).toBeGreaterThan(0.1);
  });

  it("does not nod while idle", () => {
    const frames = run(withSeed(3), 60 * 20);
    expect(frames.every((p) => p.headNod === 0)).toBe(true);
  });

  it("scales nod size with nodStrength", () => {
    const peak = (strength: number): number =>
      Math.max(
        ...run(withSeed(1, { nodStrength: strength }), 240, (i) => ({ open: i >= 30 ? 0.6 : 0 })).map((p) =>
          Math.abs(p.headNod),
        ),
      );
    expect(peak(2)).toBeGreaterThan(peak(1) * 1.5);
  });

  it("treats non-positive or non-finite dt as 0 and clamps large dt to 0.1", () => {
    const b = createBehavior(withSeed(1));
    const base = (dt: number): FaceParams =>
      stepBehavior(b, { dt, now: 0, speech: SILENT, micRms: 0, mouth: NO_MOUTH }).params;
    expect(base(Number.NaN)).toEqual(base(0));
    expect(base(-1)).toEqual(base(0));
    expect(base(Number.POSITIVE_INFINITY)).toEqual(base(0));
    expect(base(10)).toEqual(base(0.1));
  });

  it("is pure: stepping the same behavior twice gives the same result", () => {
    const b = createBehavior(withSeed(4));
    const a = advance(b, 1, { open: 0.5 });
    expect(advance(b, 1, { open: 0.5 })).toEqual(a);
    expect(a.behavior).not.toBe(b);
  });

  it("creates a time-seeded behavior when no seed is given", () => {
    expect(() => advance(createBehavior(DEFAULT_BEHAVIOR), 0)).not.toThrow();
  });
});

describe("resolveBehavior", () => {
  it("merges over DEFAULT_BEHAVIOR and deep-merges audio", () => {
    const out = resolveBehavior({ blink: false, audio: { gate: 0.3 } });
    expect(out).toEqual({ ...DEFAULT_BEHAVIOR, blink: false, audio: { ...DEFAULT_AUDIO_TUNING, gate: 0.3 } });
    expect(Object.isFrozen(out)).toBe(true);
    expect(resolveBehavior(undefined)).toEqual(DEFAULT_BEHAVIOR);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, "1"])("throws INVALID_INPUT for nodStrength %s", (nodStrength) => {
    expect(() => resolveBehavior({ nodStrength: nodStrength as number })).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
  });

  it("throws INVALID_INPUT for bad audio tuning", () => {
    expect(() => resolveBehavior({ audio: { range: -1 } })).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });
});
