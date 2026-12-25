import { describe, expect, it } from "vitest";
import { normalizeBase, portraitUrl } from "./base";

describe("portraitUrl", () => {
  it("points at the pack folder, which has no category in its name", () => {
    expect(portraitUrl("stylized-af-f-1", "/avatars/")).toBe("/avatars/realistic/af-f-1/avatar.webp");
    expect(portraitUrl("real-as-f-13", "/avatars/")).toBe("/avatars/realistic/as-f-13/avatar.webp");
  });
});

describe("normalizeBase", () => {
  it("adds a trailing slash when missing", () => {
    expect(normalizeBase("https://cdn.example.com/pack")).toBe("https://cdn.example.com/pack/");
  });

  it("keeps a base that already ends with a slash", () => {
    expect(normalizeBase("https://cdn.example.com/pack/")).toBe("https://cdn.example.com/pack/");
    expect(normalizeBase("/@fs/D:/repo/packages/avatars/")).toBe("/@fs/D:/repo/packages/avatars/");
  });
});
