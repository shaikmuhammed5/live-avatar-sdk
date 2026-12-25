import { describe, expect, it } from "vitest";
import type { AudioFeatures } from "../audio/features";
import { mixMouth } from "./mix";
import { VISEME_TARGETS } from "./targets";

const DT = 1 / 60;
const loud: AudioFeatures = { open: 0.9, width: 0.4, round: 0.3, energy: 1 };
const active = (v: keyof typeof VISEME_TARGETS) => ({ target: VISEME_TARGETS[v], active: true });
const idle = { target: VISEME_TARGETS.sil, active: false };

describe("mixMouth", () => {
  it("PP at full mode with loud fft keeps jawOpen 0", () => {
    const { mouth } = mixMouth(loud, 0, active("PP"), 1, DT);
    expect(mouth.jawOpen).toBe(0);
    expect(mouth.lipPress).toBe(1);
  });

  it("aa caps nothing: jawOpen equals fft.open", () => {
    const { mouth } = mixMouth(loud, 0, active("aa"), 1, DT);
    expect(mouth.jawOpen).toBe(loud.open);
  });

  it("mode 0 yields the pure fft mouth", () => {
    const { mouth } = mixMouth(loud, 0, idle, 0, DT);
    expect(mouth).toEqual({ jawOpen: 0.9, mouthWide: 0.4, mouthRound: 0.3, lipPress: 0, tongueUp: 0 });
  });

  it("blends fft and viseme shape at partial mode", () => {
    const { mouth } = mixMouth(loud, 0, active("ou"), 0.5, 0);
    expect(mouth.mouthRound).toBeCloseTo((loud.round + 1) / 2, 10);
  });

  it("mode reaches 1 after 120 ms of active samples at dt 1/60", () => {
    let mode = 0;
    for (let i = 0; i < 8; i++) mode = mixMouth(loud, 0, active("aa"), mode, DT).mode;
    expect(mode).toBe(1);
  });

  it("mode is partway before 120 ms", () => {
    let mode = 0;
    for (let i = 0; i < 4; i++) mode = mixMouth(loud, 0, active("aa"), mode, DT).mode;
    expect(mode).toBeGreaterThan(0.4);
    expect(mode).toBeLessThan(0.7);
  });

  it("decays back to 0 after 120 ms inactive", () => {
    let mode = 1;
    for (let i = 0; i < 8; i++) mode = mixMouth(loud, 0, idle, mode, DT).mode;
    expect(mode).toBe(0);
  });

  it("returns frozen results", () => {
    const out = mixMouth(loud, 0, active("aa"), 0.5, DT);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.mouth)).toBe(true);
  });

  it("uses the audio press on the fft path", () => {
    expect(mixMouth(loud, 0.5, idle, 0, DT).mouth.lipPress).toBe(0.5);
  });

  it("keeps the viseme lipPress at full mode whatever the audio press", () => {
    expect(mixMouth(loud, 0.5, active("aa"), 1, DT).mouth.lipPress).toBe(VISEME_TARGETS.aa.lipPress);
    expect(mixMouth(loud, 0.5, active("PP"), 1, DT).mouth.lipPress).toBe(VISEME_TARGETS.PP.lipPress);
  });
});
