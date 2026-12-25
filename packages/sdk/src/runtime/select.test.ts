import { describe, expect, it } from "vitest";
import { MAX_LIVE_WEBGL, selectRenderer } from "./select";

describe("selectRenderer", () => {
  it("caps live WebGL contexts at 8", () => {
    expect(MAX_LIVE_WEBGL).toBe(8);
  });

  it("auto picks canvas2d when 8 WebGL avatars are already live", () => {
    expect(selectRenderer("auto", 8, true)).toBe("canvas2d");
  });

  it("auto picks canvas2d when WebGL2 is unavailable", () => {
    expect(selectRenderer("auto", 0, false)).toBe("canvas2d");
  });

  it("auto picks webgl below the cap when WebGL2 is available", () => {
    expect(selectRenderer("auto", 7, true)).toBe("webgl");
  });

  it("explicit webgl picks webgl when available", () => {
    expect(selectRenderer("webgl", 0, true)).toBe("webgl");
  });

  it("explicit webgl falls back to canvas2d when WebGL2 is unavailable", () => {
    expect(selectRenderer("webgl", 0, false)).toBe("canvas2d");
  });

  it("explicit canvas2d always picks canvas2d", () => {
    expect(selectRenderer("canvas2d", 0, true)).toBe("canvas2d");
  });
});
