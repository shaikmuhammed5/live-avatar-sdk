import { describe, expect, it } from "vitest";
import { CATEGORIES, categoryOf } from "./categories.mjs";

describe("categoryOf", () => {
  const stylized = new Set(["af-f-1"]);

  it("marks listed ids stylized", () => {
    expect(categoryOf("af-f-1", stylized)).toBe("stylized");
  });

  it("treats every other id as real", () => {
    expect(categoryOf("af-f-4", stylized)).toBe("real");
  });

  it("lists the two categories", () => {
    expect(CATEGORIES).toEqual(["real", "stylized"]);
  });
});
