import { describe, expect, it } from "vitest";
import { REGION_ORDER, toAvatarFilter } from "./filter";

describe("toAvatarFilter", () => {
  it("drops both keys when gender and region are all", () => {
    expect(toAvatarFilter({ gender: "all", region: "all", category: "all" })).toEqual({});
  });

  it("passes concrete gender and region through", () => {
    expect(toAvatarFilter({ gender: "female", region: "af", category: "real" })).toEqual({ gender: "female", region: "af", category: "real" });
  });

  it("keeps only the concrete key when the other is all", () => {
    expect(toAvatarFilter({ gender: "male", region: "all", category: "all" })).toEqual({ gender: "male" });
    expect(toAvatarFilter({ gender: "all", region: "eu", category: "all" })).toEqual({ region: "eu" });
  });
});

describe("category filter", () => {
  it("passes stylized through on its own", () => {
    expect(toAvatarFilter({ gender: "all", region: "all", category: "stylized" })).toEqual({ category: "stylized" });
  });
});

describe("REGION_ORDER", () => {
  it("lists every region once in display order", () => {
    expect(REGION_ORDER).toEqual(["af", "as", "eu", "na", "sa", "oc"]);
  });
});
