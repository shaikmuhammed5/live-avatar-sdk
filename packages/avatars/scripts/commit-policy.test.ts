import { describe, expect, it } from "vitest";
import { shouldCommit } from "./commit-policy.mjs";

describe("shouldCommit", () => {
  it("commits when every portrait built", () => {
    expect(shouldCommit(54, 54, 6)).toBe(true);
  });

  it("commits at exactly the failure threshold", () => {
    expect(shouldCommit(48, 54, 6)).toBe(true);
  });

  it("refuses one past the failure threshold", () => {
    expect(shouldCommit(47, 54, 6)).toBe(false);
  });

  it("refuses when nothing built, even if the threshold would allow it", () => {
    expect(shouldCommit(0, 5, 6)).toBe(false);
    expect(shouldCommit(0, 54, 6)).toBe(false);
  });
});
