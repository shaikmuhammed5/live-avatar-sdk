import { describe, expect, it } from "vitest";
import { appendTimeline, normalizeTimeline, sampleTimeline } from "./timeline";
import { VISEME_TARGETS } from "./targets";

describe("VISEME_TARGETS", () => {
  it("is deeply frozen", () => {
    expect(Object.isFrozen(VISEME_TARGETS)).toBe(true);
    expect(Object.isFrozen(VISEME_TARGETS.PP)).toBe(true);
  });

  it("honours the pinned values", () => {
    expect(VISEME_TARGETS.sil).toEqual({ mouthWide: 0, mouthRound: 0, lipPress: 0, jawOpenMax: 0.06, tongueUp: 0 });
    expect(VISEME_TARGETS.PP).toEqual({ mouthWide: 0.1, mouthRound: 0.1, lipPress: 1, jawOpenMax: 0, tongueUp: 0 });
    expect(VISEME_TARGETS.aa.jawOpenMax).toBe(1);
    expect(VISEME_TARGETS.ou.mouthRound).toBe(1);
    expect(VISEME_TARGETS.oh.mouthRound).toBeGreaterThanOrEqual(0.7);
    expect(VISEME_TARGETS.E.mouthWide).toBeGreaterThanOrEqual(0.6);
    expect(VISEME_TARGETS.ih.mouthWide).toBeGreaterThanOrEqual(0.7);
    expect(VISEME_TARGETS.TH.tongueUp).toBe(1);
    expect(VISEME_TARGETS.DD.tongueUp).toBeGreaterThanOrEqual(0.7);
    expect(VISEME_TARGETS.FF.lipPress).toBeGreaterThanOrEqual(0.5);
  });

  it("lets vowels open close to a conversational speech peak (jaw about 0.46) while consonants stay narrow", () => {
    expect(VISEME_TARGETS.E.jawOpenMax).toBeGreaterThanOrEqual(0.4);
    expect(VISEME_TARGETS.oh.jawOpenMax).toBeGreaterThanOrEqual(0.4);
    expect(VISEME_TARGETS.ih.jawOpenMax).toBeGreaterThanOrEqual(0.3);
    expect(VISEME_TARGETS.ou.jawOpenMax).toBeGreaterThanOrEqual(0.3);
    (["PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn"] as const).forEach((id) => expect(VISEME_TARGETS[id].jawOpenMax).toBeLessThan(0.25));
  });
});

describe("normalizeTimeline", () => {
  it("sorts and drops {viseme:'XX'} and {t:NaN}", () => {
    const out = normalizeTimeline([
      { t: 0.5, viseme: "aa" },
      { t: 0.1, viseme: "PP" },
      { t: 0.2, viseme: "XX" },
      { t: Number.NaN, viseme: "oh" },
    ]);
    expect(out).toEqual([
      { t: 0.1, viseme: "PP" },
      { t: 0.5, viseme: "aa" },
    ]);
  });

  it("drops malformed entries, negative t and out-of-range weights", () => {
    const out = normalizeTimeline([
      null,
      "aa",
      42,
      { t: -1, viseme: "aa" },
      { t: Infinity, viseme: "aa" },
      { t: 0.1, viseme: "aa", weight: 2 },
      { t: 0.1, viseme: "aa", weight: Number.NaN },
      { t: 0.1, viseme: "constructor" },
      { t: 0.3, viseme: "oh", weight: 0.5 },
    ]);
    expect(out).toEqual([{ t: 0.3, viseme: "oh", weight: 0.5 }]);
  });

  it("is stable for equal t", () => {
    const out = normalizeTimeline([
      { t: 0.1, viseme: "aa" },
      { t: 0.1, viseme: "oh" },
      { t: 0.1, viseme: "ou" },
    ]);
    expect(out.map((e) => e.viseme)).toEqual(["aa", "oh", "ou"]);
  });

  it("returns a frozen array of frozen events and does not touch the input", () => {
    const input = [{ t: 0.2, viseme: "aa" }, { t: 0.1, viseme: "PP" }];
    const out = normalizeTimeline(input);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out[0])).toBe(true);
    expect(input[0]!.viseme).toBe("aa");
  });
});

describe("appendTimeline", () => {
  it("merges and sorts without mutating either side", () => {
    const a = normalizeTimeline([{ t: 0.1, viseme: "PP" }, { t: 0.5, viseme: "aa" }]);
    const out = appendTimeline(a, [{ t: 0.3, viseme: "oh" }, { t: 1, viseme: "bad" }]);
    expect(out.map((e) => e.t)).toEqual([0.1, 0.3, 0.5]);
    expect(a).toHaveLength(2);
  });
});

describe("sampleTimeline", () => {
  const tl = normalizeTimeline([
    { t: 1, viseme: "aa" },
    { t: 2, viseme: "PP" },
    { t: 3, viseme: "oh" },
  ]);

  it("sample 30 ms into a PP after aa is mid-crossfade from the anticipated half press: 0.5 < lipPress < 1", () => {
    const { target, active } = sampleTimeline(tl, 2.03);
    expect(active).toBe(true);
    expect(target.lipPress).toBeGreaterThan(0.5);
    expect(target.lipPress).toBeLessThan(1);
    expect(target.jawOpenMax).toBeGreaterThan(VISEME_TARGETS.PP.jawOpenMax);
    expect(target.jawOpenMax).toBeLessThan(VISEME_TARGETS.aa.jawOpenMax);
  });

  it("sample after the 60 ms window equals the target exactly", () => {
    expect(sampleTimeline(tl, 2.06).target).toEqual(VISEME_TARGETS.PP);
    expect(sampleTimeline(tl, 2.5).target).toEqual(VISEME_TARGETS.PP);
  });

  it("clock jump backwards from 2.0 s to 0.5 s returns the event active at 0.5 s", () => {
    const events = normalizeTimeline([
      { t: 0.2, viseme: "ih" },
      { t: 0.4, viseme: "E" },
      { t: 1.5, viseme: "oh" },
      { t: 2, viseme: "aa" },
    ]);
    expect(sampleTimeline(events, 2.1).target).toEqual(VISEME_TARGETS.aa);
    expect(sampleTimeline(events, 0.5).target).toEqual(VISEME_TARGETS.E);
  });

  it("inactive beyond last + 0.25 s and on empty timeline", () => {
    expect(sampleTimeline(tl, 3.25).active).toBe(true);
    const late = sampleTimeline(tl, 3.26);
    expect(late.active).toBe(false);
    expect(late.target).toEqual(VISEME_TARGETS.sil);
    const empty = sampleTimeline(normalizeTimeline([]), 1);
    expect(empty.active).toBe(false);
    expect(empty.target).toEqual(VISEME_TARGETS.sil);
  });

  it("is inactive with the sil target before the first event", () => {
    const early = sampleTimeline(tl, 0.5);
    expect(early.active).toBe(false);
    expect(early.target).toEqual(VISEME_TARGETS.sil);
  });

  it("crossfades from sil into the first event", () => {
    const { target } = sampleTimeline(tl, 1.03);
    expect(target.jawOpenMax).toBeGreaterThan(VISEME_TARGETS.sil.jawOpenMax);
    expect(target.jawOpenMax).toBeLessThan(VISEME_TARGETS.aa.jawOpenMax);
  });

  it("scales the target toward sil by event weight", () => {
    const half = normalizeTimeline([{ t: 0, viseme: "aa", weight: 0.5 }]);
    const { target } = sampleTimeline(half, 0.1);
    expect(target.jawOpenMax).toBeCloseTo((VISEME_TARGETS.sil.jawOpenMax + VISEME_TARGETS.aa.jawOpenMax) / 2, 10);
    const zero = normalizeTimeline([{ t: 0, viseme: "aa", weight: 0 }]);
    expect(sampleTimeline(zero, 0.1).target).toEqual(VISEME_TARGETS.sil);
  });
});

describe("sampleTimeline anticipation", () => {
  const aaPp = normalizeTimeline([
    { t: 0, viseme: "aa" },
    { t: 0.3, viseme: "PP" },
  ]);

  it("starts pressing the lips just before a PP", () => {
    const { target } = sampleTimeline(aaPp, 0.275);
    expect(target.lipPress).toBeGreaterThan(0);
    expect(target.lipPress).toBeLessThan(VISEME_TARGETS.PP.lipPress);
  });

  it("leaves the target alone outside the anticipation window", () => {
    expect(sampleTimeline(aaPp, 0.2).target).toEqual(VISEME_TARGETS.aa);
  });

  it("only blends mouthRound and lipPress", () => {
    const { target } = sampleTimeline(aaPp, 0.29);
    expect(target.jawOpenMax).toBe(VISEME_TARGETS.aa.jawOpenMax);
    expect(target.mouthWide).toBe(VISEME_TARGETS.aa.mouthWide);
    expect(target.tongueUp).toBe(VISEME_TARGETS.aa.tongueUp);
  });

  it("caps the anticipation at half the way to the next target", () => {
    const { target } = sampleTimeline(aaPp, 0.2999);
    expect(target.lipPress).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(target.lipPress).toBeGreaterThan(0.45);
  });

  it("starts rounding the lips before an ou", () => {
    const aaOu = normalizeTimeline([
      { t: 0, viseme: "aa" },
      { t: 0.3, viseme: "ou" },
    ]);
    const early = sampleTimeline(aaOu, 0.26).target.mouthRound;
    const late = sampleTimeline(aaOu, 0.29).target.mouthRound;
    expect(early).toBeGreaterThan(VISEME_TARGETS.aa.mouthRound);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(VISEME_TARGETS.ou.mouthRound);
  });

  it("stays continuous across the event boundary instead of snapping back", () => {
    const before = sampleTimeline(aaPp, 0.3 - 1e-6).target;
    const at = sampleTimeline(aaPp, 0.3).target;
    expect(at.lipPress).toBeCloseTo(before.lipPress, 3);
    expect(at.mouthRound).toBeCloseTo(before.mouthRound, 3);
    expect(at.jawOpenMax).toBeCloseTo(before.jawOpenMax, 3);
  });

  it("keeps the last event unchanged when there is no next event", () => {
    const single = normalizeTimeline([{ t: 0, viseme: "aa" }]);
    expect(sampleTimeline(single, 0.2).target).toEqual(VISEME_TARGETS.aa);
    expect(sampleTimeline(aaPp, 0.5).target).toEqual(VISEME_TARGETS.PP);
  });
});

describe("normalizeTimeline untrusted input", () => {
  it.each([null, undefined, "aa", 3, { t: 0, viseme: "aa" }])("returns an empty frozen timeline for non-array %s", (input) => {
    const out = normalizeTimeline(input as never);
    expect(out).toEqual([]);
    expect(Object.isFrozen(out)).toBe(true);
  });

  it("appendTimeline ignores a non-array batch", () => {
    const base = normalizeTimeline([{ t: 0, viseme: "aa" }]);
    expect(appendTimeline(base, null as never)).toEqual(base);
  });
});
