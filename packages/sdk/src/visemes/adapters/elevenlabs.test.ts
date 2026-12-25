import { describe, expect, it } from "vitest";
import { AvatarError } from "../../core/errors";
import { fromElevenLabsAlignment } from "./elevenlabs";

const align = (text: string, step = 0.1) => ({
  characters: [...text],
  character_start_times_seconds: [...text].map((_, i) => Number((i * step).toFixed(3))),
});

describe("fromElevenLabsAlignment", () => {
  it("maps 'the map' to TH, E, sil, PP, aa, PP at group start times", () => {
    expect(fromElevenLabsAlignment(align("the map"))).toEqual([
      { t: 0, viseme: "TH" },
      { t: 0.2, viseme: "E" },
      { t: 0.3, viseme: "sil" },
      { t: 0.4, viseme: "PP" },
      { t: 0.5, viseme: "aa" },
      { t: 0.6, viseme: "PP" },
    ]);
  });

  it("merges the double l in hello and lets h emit nothing", () => {
    expect(fromElevenLabsAlignment(align("hello"))).toEqual([
      { t: 0.1, viseme: "E" },
      { t: 0.2, viseme: "nn" },
      { t: 0.4, viseme: "oh" },
    ]);
  });

  it("maps ship to CH, ih, PP", () => {
    expect(fromElevenLabsAlignment(align("ship")).map((e) => e.viseme)).toEqual(["CH", "ih", "PP"]);
  });

  it("handles each digraph", () => {
    const first = (text: string) => fromElevenLabsAlignment(align(text))[0]?.viseme;
    expect(first("th")).toBe("TH");
    expect(first("sh")).toBe("CH");
    expect(first("ch")).toBe("CH");
    expect(first("ph")).toBe("FF");
    expect(first("ng")).toBe("kk");
    expect(first("oo")).toBe("ou");
    expect(first("ee")).toBe("ih");
  });

  it("maps each single letter", () => {
    const cases: Record<string, string> = {
      a: "aa", e: "E", i: "ih", o: "oh", u: "ou", y: "ih", b: "PP", m: "PP", p: "PP",
      f: "FF", v: "FF", d: "DD", t: "DD", c: "kk", g: "kk", k: "kk", q: "kk", x: "kk",
      j: "CH", s: "SS", z: "SS", l: "nn", n: "nn", r: "RR", w: "ou",
    };
    for (const [letter, viseme] of Object.entries(cases)) {
      expect(fromElevenLabsAlignment(align(letter))).toEqual([{ t: 0, viseme }]);
    }
  });

  it("lowercases input", () => {
    expect(fromElevenLabsAlignment(align("SHIP")).map((e) => e.viseme)).toEqual(["CH", "ih", "PP"]);
  });

  it("treats digits and punctuation as sil and merges consecutive sil", () => {
    expect(fromElevenLabsAlignment(align("a, 1b"))).toEqual([
      { t: 0, viseme: "aa" },
      { t: 0.1, viseme: "sil" },
      { t: 0.4, viseme: "PP" },
    ]);
  });

  it("ignores a leading h and an h that follows a sil", () => {
    expect(fromElevenLabsAlignment(align("h")).length).toBe(0);
    expect(fromElevenLabsAlignment(align("a h")).map((e) => e.viseme)).toEqual(["aa", "sil"]);
  });

  it("extends the previous viseme over a standalone h", () => {
    expect(fromElevenLabsAlignment(align("aha"))).toEqual([{ t: 0, viseme: "aa" }]);
  });

  it("returns a frozen timeline", () => {
    expect(Object.isFrozen(fromElevenLabsAlignment(align("a")))).toBe(true);
  });

  it("throws INVALID_INPUT when the array lengths differ", () => {
    const run = () => fromElevenLabsAlignment({ characters: ["a", "b"], character_start_times_seconds: [0] });
    expect(run).toThrow(AvatarError);
    expect(run).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });
});

describe("fromElevenLabsAlignment untrusted input", () => {
  it("returns an empty timeline when the input or its arrays are not arrays", () => {
    expect(fromElevenLabsAlignment(null as never)).toEqual([]);
    expect(fromElevenLabsAlignment({ characters: "map", character_start_times_seconds: [0, 0.1, 0.2] } as never)).toEqual([]);
    expect(fromElevenLabsAlignment({ characters: ["m"], character_start_times_seconds: null } as never)).toEqual([]);
  });

  it("skips non-string characters and keeps the others on their own times", () => {
    const out = fromElevenLabsAlignment({
      characters: ["m", 7, null, "a"] as never,
      character_start_times_seconds: [0, 0.1, 0.2, 0.3],
    });
    expect(out).toEqual([
      { t: 0, viseme: "PP" },
      { t: 0.3, viseme: "aa" },
    ]);
  });
});
