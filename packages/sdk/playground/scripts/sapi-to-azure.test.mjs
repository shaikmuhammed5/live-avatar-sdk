import { describe, expect, it } from "vitest";
import { sapiToAzure } from "./sapi-to-azure.mjs";

const raw = {
  voice: "Test Voice",
  events: [
    { visemeId: 0, audioOffset: 0, dur: 850000 },
    { visemeId: 21, audioOffset: 1100000, dur: 600000 },
    { visemeId: 2, audioOffset: 1900000, dur: 1500000 },
    { visemeId: 0, audioOffset: 4400000, dur: 400000 },
  ],
};

describe("sapiToAzure", () => {
  it("takes offsets from the running sum of durations, not AudioPosition", () => {
    const out = sapiToAzure(raw);

    expect(out.map((v) => v.audioOffset)).toEqual([0, 850000, 1450000, 2950000]);
    expect(out.map((v) => v.visemeId)).toEqual([0, 21, 2, 0]);
  });

  it("ends the last viseme at the total of all durations", () => {
    const out = sapiToAzure(raw);
    const total = raw.events.reduce((sum, e) => sum + e.dur, 0);

    expect(out.at(-1).audioOffset + raw.events.at(-1).dur).toBe(total);
  });

  it("emits only the Azure fields and leaves the input untouched", () => {
    const before = JSON.stringify(raw);
    const out = sapiToAzure(raw);

    expect(Object.keys(out[0]).sort()).toEqual(["audioOffset", "visemeId"]);
    expect(JSON.stringify(raw)).toBe(before);
  });

  it("returns an empty timeline for no events", () => {
    expect(sapiToAzure({ voice: "x", events: [] })).toEqual([]);
  });
});
