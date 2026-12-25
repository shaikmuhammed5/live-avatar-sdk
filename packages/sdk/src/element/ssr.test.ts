import { describe, expect, it } from "vitest";

describe("element entry in a non-DOM environment", () => {
  it("imports without throwing and does not register anything", async () => {
    expect(typeof HTMLElement).toBe("undefined");
    expect(typeof customElements).toBe("undefined");
    const mod = await import("./index");
    expect(typeof mod.LiveAvatarElement).toBe("function");
  });
});
