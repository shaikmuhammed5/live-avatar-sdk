import { describe, expect, it } from "vitest";
import { AvatarError } from "../core/errors";
import { decodeInput, MAX_DETECT_SIDE, MAX_INPUT_BYTES } from "./input";

async function solidBlob(width: number, height: number, type: "image/png" | "image/jpeg"): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#3a6ea5";
  ctx.fillRect(0, 0, width, height);
  return canvas.convertToBlob({ type });
}

function exifOrientationApp1(orientation: number): Uint8Array<ArrayBuffer> {
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...body]);
}

async function withOrientation(jpeg: Blob, orientation: number): Promise<Blob> {
  const buffer = await jpeg.arrayBuffer();
  const app1 = exifOrientationApp1(orientation);
  return new Blob([buffer.slice(0, 2), app1, buffer.slice(2)], { type: "image/jpeg" });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("decodeInput", () => {
  it("throws INVALID_INPUT for a text/plain blob", async () => {
    const error = await rejection(decodeInput(new Blob(["hello"], { type: "text/plain" })));
    expect(error).toBeInstanceOf(AvatarError);
    expect((error as AvatarError).code).toBe("INVALID_INPUT");
  });

  it("throws INVALID_INPUT for a blob over 15 MB", async () => {
    const big = new Blob([new Uint8Array(MAX_INPUT_BYTES + 1024 * 1024)], { type: "image/png" });
    const error = await rejection(decodeInput(big));
    expect((error as AvatarError).code).toBe("INVALID_INPUT");
  });

  it("throws INVALID_INPUT for corrupt bytes with a valid MIME", async () => {
    const corrupt = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: "image/png" });
    const error = await rejection(decodeInput(corrupt));
    expect(error).toBeInstanceOf(AvatarError);
    expect((error as AvatarError).code).toBe("INVALID_INPUT");
    expect((error as AvatarError).cause).toBeDefined();
  });

  it("decodes an 8000x4000 PNG downscaled to 2048x1024", async () => {
    const bitmap = await decodeInput(await solidBlob(8000, 4000, "image/png"));
    expect([bitmap.width, bitmap.height]).toEqual([MAX_DETECT_SIDE, MAX_DETECT_SIDE / 2]);
    bitmap.close();
  });

  it("leaves images at or under 2048 untouched", async () => {
    const bitmap = await decodeInput(await solidBlob(300, 200, "image/png"));
    expect([bitmap.width, bitmap.height]).toEqual([300, 200]);
    bitmap.close();
  });

  it("decodes an EXIF orientation 6 JPEG as portrait", async () => {
    const jpeg = await withOrientation(await solidBlob(40, 20, "image/jpeg"), 6);
    const bitmap = await decodeInput(jpeg);
    expect([bitmap.width, bitmap.height]).toEqual([20, 40]);
    bitmap.close();
  });

  it("downscales a large rotated JPEG using its upright dimensions", async () => {
    const jpeg = await withOrientation(await solidBlob(4000, 2000, "image/jpeg"), 6);
    const bitmap = await decodeInput(jpeg);
    expect([bitmap.width, bitmap.height]).toEqual([MAX_DETECT_SIDE / 2, MAX_DETECT_SIDE]);
    bitmap.close();
  });
});
