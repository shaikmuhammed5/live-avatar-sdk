import { describe, expect, it, vi } from "vitest";
import { bitmapToPixels, pixelsToBitmap, type Pixels } from "./pixels";

function sample(): Pixels {
  const width = 4;
  const height = 3;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.set([(i * 20) % 256, (i * 40) % 256, (i * 60) % 256, 255], i * 4);
  }
  return { data, width, height };
}

describe("pixels", () => {
  it("round-trips RGBA pixels through an ImageBitmap", async () => {
    const original = sample();
    const bitmap = await pixelsToBitmap(original);
    const back = bitmapToPixels(bitmap);
    bitmap.close();
    expect([back.width, back.height]).toEqual([original.width, original.height]);
    expect([...back.data]).toEqual([...original.data]);
  });

  it("throws CREATE_FAILED when no 2d context is available", async () => {
    const bitmap = await pixelsToBitmap(sample());
    const getContext = vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);
    try {
      expect(() => bitmapToPixels(bitmap)).toThrow(expect.objectContaining({ name: "AvatarError", code: "CREATE_FAILED" }));
    } finally {
      getContext.mockRestore();
      bitmap.close();
    }
  });
});
