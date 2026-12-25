import { describe, expect, it } from "vitest";
import { compareIds, displayName, parseId } from "./naming.mjs";

describe("portrait naming", () => {
  it("parses {code}-{f|m}-{n} ids", () => {
    expect(parseId("as-f-13")).toEqual({
      id: "as-f-13",
      region: "as",
      gender: "female",
      variant: 13,
      manifest: "realistic/as-f-13/avatar.json",
    });
    expect(parseId("na-m-1").gender).toBe("male");
  });

  it("rejects unknown regions and old long ids", () => {
    expect(() => parseId("xx-f-1")).toThrow("unexpected portrait id");
    expect(() => parseId("south-asia-female-1")).toThrow("unexpected portrait id");
    expect(() => parseId("eu-f-0")).toThrow("unexpected portrait id");
  });

  it("builds display names from the continent", () => {
    expect(displayName("sa-m-4")).toBe("South America Male 4");
    expect(displayName("eu-f-10")).toBe("Europe Female 10");
  });

  it("sorts variants numerically", () => {
    expect(["as-f-10", "as-f-2", "af-m-1"].sort(compareIds)).toEqual(["af-m-1", "as-f-2", "as-f-10"]);
  });
});
