import { describe, expect, it } from "vitest";
import { AvatarError } from "../../core/errors";
import { fromAzureVisemes } from "./azure";

describe("fromAzureVisemes", () => {
  it("converts 100 ns ticks to seconds and maps the id", () => {
    expect(fromAzureVisemes([{ visemeId: 21, audioOffset: 5_000_000 }])).toEqual([{ t: 0.5, viseme: "PP" }]);
  });

  it("maps every id 0-21 per the Azure table", () => {
    const expected = [
      "sil", "aa", "aa", "oh", "E", "RR", "ih", "ou", "oh", "aa", "oh",
      "aa", "kk", "RR", "nn", "SS", "CH", "TH", "FF", "DD", "kk", "PP",
    ];
    const events = expected.map((_, id) => ({ visemeId: id, audioOffset: id * 1_000_000 }));
    expect(fromAzureVisemes(events).map((e) => e.viseme)).toEqual(expected.filter((v, i) => i === 0 || v !== expected[i - 1]));
  });

  it("merges consecutive identical visemes into the first", () => {
    const tl = fromAzureVisemes([
      { visemeId: 1, audioOffset: 1_000_000 },
      { visemeId: 2, audioOffset: 2_000_000 },
      { visemeId: 21, audioOffset: 3_000_000 },
    ]);
    expect(tl).toEqual([
      { t: 0.1, viseme: "aa" },
      { t: 0.3, viseme: "PP" },
    ]);
  });

  it("returns a frozen timeline and an empty one for no input", () => {
    expect(Object.isFrozen(fromAzureVisemes([{ visemeId: 0, audioOffset: 0 }]))).toBe(true);
    expect(fromAzureVisemes([])).toEqual([]);
  });

  it.each([-1, 22, 1.5, Number.NaN])("throws INVALID_INPUT for visemeId %s", (visemeId) => {
    const run = () => fromAzureVisemes([{ visemeId, audioOffset: 0 }]);
    expect(run).toThrow(AvatarError);
    expect(run).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });
});
