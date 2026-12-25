import { describe, expect, it } from "vitest";
import { fromPhonemes } from "./phonemes";

const items = (symbols: readonly string[]) => symbols.map((phoneme, i) => ({ phoneme, start: i * 0.1 }));

describe("fromPhonemes arpabet", () => {
  it("maps M AH1 M to PP, aa, PP with start times", () => {
    expect(fromPhonemes(items(["M", "AH1", "M"]), "arpabet")).toEqual([
      { t: 0, viseme: "PP" },
      { t: 0.1, viseme: "aa" },
      { t: 0.2, viseme: "PP" },
    ]);
  });

  it("is case-insensitive and strips stress digits", () => {
    expect(fromPhonemes(items(["m", "ah0", "Iy2"]), "arpabet").map((e) => e.viseme)).toEqual(["PP", "aa", "ih"]);
  });

  it("maps each ARPAbet group", () => {
    const cases: Record<string, string> = {
      AA: "aa", AE: "aa", AH: "aa", AY: "aa", AW: "aa", EH: "E", EY: "E",
      IH: "ih", IY: "ih", Y: "ih", AO: "oh", OW: "oh", OY: "oh",
      UH: "ou", UW: "ou", W: "ou", ER: "RR", R: "RR", P: "PP", B: "PP", M: "PP",
      F: "FF", V: "FF", TH: "TH", DH: "TH", T: "DD", D: "DD",
      K: "kk", G: "kk", NG: "kk", HH: "kk", CH: "CH", JH: "CH", SH: "CH", ZH: "CH",
      S: "SS", Z: "SS", N: "nn", L: "nn",
    };
    for (const [symbol, viseme] of Object.entries(cases)) {
      expect(fromPhonemes([{ phoneme: symbol, start: 0 }], "arpabet")).toEqual([{ t: 0, viseme }]);
    }
  });

  it("drops unknown symbols and merges consecutive identical visemes", () => {
    const tl = fromPhonemes(items(["P", "B", "XX", "M", "AA"]), "arpabet");
    expect(tl).toEqual([
      { t: 0, viseme: "PP" },
      { t: 0.4, viseme: "aa" },
    ]);
  });
});

describe("fromPhonemes ipa", () => {
  it("gives PP aa PP for m, ʌ, m as three items", () => {
    expect(fromPhonemes(items(["m", "ʌ", "m"]), "ipa").map((e) => e.viseme)).toEqual(["PP", "aa", "PP"]);
  });

  it("drops unknown IPA symbols", () => {
    expect(fromPhonemes(items(["m", "?", "ʌ"]), "ipa")).toEqual([
      { t: 0, viseme: "PP" },
      { t: 0.2, viseme: "aa" },
    ]);
  });

  it("strips length and stress marks before lookup", () => {
    expect(fromPhonemes(items(["ˈɑː", "ˌiː"]), "ipa").map((e) => e.viseme)).toEqual(["aa", "ih"]);
  });

  it("maps each IPA group including multi-character symbols", () => {
    const cases: Record<string, string> = {
      ɑ: "aa", æ: "aa", ʌ: "aa", ə: "aa", a: "aa", aɪ: "aa", aʊ: "aa",
      ɛ: "E", e: "E", eɪ: "E", ɪ: "ih", i: "ih", j: "ih",
      ɔ: "oh", o: "oh", oʊ: "oh", ɔɪ: "oh", ʊ: "ou", u: "ou", w: "ou",
      ɝ: "RR", ɚ: "RR", ɹ: "RR", r: "RR", p: "PP", b: "PP", m: "PP",
      f: "FF", v: "FF", θ: "TH", ð: "TH", t: "DD", d: "DD",
      k: "kk", g: "kk", ŋ: "kk", h: "kk", tʃ: "CH", dʒ: "CH", ʃ: "CH", ʒ: "CH",
      s: "SS", z: "SS", n: "nn", l: "nn",
    };
    for (const [symbol, viseme] of Object.entries(cases)) {
      expect(fromPhonemes([{ phoneme: symbol, start: 0 }], "ipa")).toEqual([{ t: 0, viseme }]);
    }
  });

  it("does not apply ARPAbet symbols to IPA input", () => {
    expect(fromPhonemes(items(["AH1"]), "ipa")).toEqual([]);
  });
});

describe("fromPhonemes untrusted input", () => {
  it("returns an empty timeline for non-array input", () => {
    expect(fromPhonemes(null as never, "arpabet")).toEqual([]);
    expect(fromPhonemes("M AH" as never, "ipa")).toEqual([]);
  });

  it("skips items whose phoneme is not a string, and non-object items", () => {
    const input = [{ phoneme: "M", start: 0 }, { phoneme: 5, start: 0.1 }, null, "AH", { phoneme: "AH1", start: 0.2 }];
    expect(fromPhonemes(input as never, "arpabet")).toEqual([
      { t: 0, viseme: "PP" },
      { t: 0.2, viseme: "aa" },
    ]);
  });
});
