import { describe, expect, it } from "vitest";
import { FORMANTS, SAMPLE_PHRASE, planSyllables, type Onset, type Vowel } from "./lip-sample";

describe("lip sample phrase", () => {
  it("exercises every vowel and every onset", () => {
    const syllables = SAMPLE_PHRASE.flat();
    const vowels = new Set(syllables.map(([, v]) => v));
    const onsets = new Set(syllables.map(([o]) => o));
    expect([...vowels].sort()).toEqual<Vowel[]>(["a", "e", "i", "o", "u"]);
    expect([...onsets].sort()).toEqual<Onset[]>(["bilabial", "fricative", "none", "plosive"]);
  });

  it("orders each vowel's formants F1 < F2 < F3", () => {
    for (const [f1, f2, f3] of Object.values(FORMANTS)) {
      expect(f1).toBeLessThan(f2);
      expect(f2).toBeLessThan(f3);
    }
  });
});

describe("planSyllables", () => {
  const plan = planSyllables(SAMPLE_PHRASE);

  it("plans one syllable per phrase entry", () => {
    expect(plan).toHaveLength(SAMPLE_PHRASE.flat().length);
  });

  it("never overlaps syllables and pauses between words", () => {
    for (let i = 1; i < plan.length; i++) {
      const prev = plan[i - 1]!;
      const next = plan[i]!;
      expect(next.start).toBeGreaterThanOrEqual(prev.start + prev.duration);
    }
    const firstWordEnd = plan[SAMPLE_PHRASE[0]!.length - 1]!;
    const secondWordStart = plan[SAMPLE_PHRASE[0]!.length]!;
    expect(secondWordStart.start - (firstWordEnd.start + firstWordEnd.duration)).toBeGreaterThan(0.1);
  });

  it("keeps pitch in a speaking range and lasts a few seconds", () => {
    for (const s of plan) {
      expect(s.pitch).toBeGreaterThanOrEqual(90);
      expect(s.pitch).toBeLessThanOrEqual(260);
    }
    const last = plan[plan.length - 1]!;
    expect(last.start + last.duration).toBeGreaterThan(3);
    expect(last.start + last.duration).toBeLessThan(12);
  });

  it("scales with the rate option", () => {
    const fast = planSyllables(SAMPLE_PHRASE, { rate: 2 });
    const end = (p: typeof plan): number => p[p.length - 1]!.start + p[p.length - 1]!.duration;
    expect(end(fast)).toBeCloseTo(end(plan) / 2, 5);
  });
});
