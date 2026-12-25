import { beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarError } from "../core/errors";
import { NOSE_TIP } from "../face/indices";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { paintPortrait, sameBytes, type Backdrop } from "../testing/portrait";
import { detectFaces } from "./detect";
import { createAvatarFromPhoto, type CreateOptions } from "./index";
import { bitmapToPixels, type Pixels } from "./pixels";
import { isPixelWorkerReady, runPixelJob } from "./run-pixels";

vi.mock("./detect", () => ({ detectFaces: vi.fn() }));

const PHOTO_W = 1000;
const PHOTO_H = 800;
const PLACE = { x: 220, y: 120, size: 560 } as const;
const BACKDROP = "#6e7f8f";
const SKIN = [217, 167, 130] as const;
const gradient: Backdrop = (x, y) => [70 + x / 10, 90 + y / 16, 140];

async function photo(): Promise<Blob> {
  const canvas = new OffscreenCanvas(PHOTO_W, PHOTO_H);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = BACKDROP;
  ctx.fillRect(0, 0, PHOTO_W, PHOTO_H);
  ctx.drawImage(fixtureTexture(640), PLACE.x, PLACE.y, PLACE.size, PLACE.size);
  return canvas.convertToBlob({ type: "image/png" });
}

function photoLandmarks(): Float32Array {
  const lm = fixtureLandmarks();
  return lm.map((v, i) => (i % 2 === 0 ? (v * PLACE.size + PLACE.x) / PHOTO_W : (v * PLACE.size + PLACE.y) / PHOTO_H));
}

function pixelAt(px: Pixels, x: number, y: number): readonly number[] {
  const i = (Math.round(y) * px.width + Math.round(x)) * 4;
  return [...px.data.subarray(i, i + 4)];
}

async function create(opts: CreateOptions = {}) {
  const steps: string[] = [];
  const result = await createAvatarFromPhoto(await photo(), { ...opts, onProgress: (s) => steps.push(s) });
  return { result, steps };
}

beforeEach(() => {
  vi.mocked(detectFaces).mockReset();
  vi.mocked(detectFaces).mockResolvedValue([photoLandmarks()]);
});

describe("createAvatarFromPhoto", () => {
  it("builds a playable 640 bundle with the backdrop removed", async () => {
    const { result, steps } = await create();
    if (!result.ok) throw new Error("expected ok");
    expect(steps).toEqual(["decode", "detect", "check", "crop", "background", "encode"]);
    const { bundle, manifest, image, preview } = result;
    expect([bundle.image.width, bundle.image.height]).toEqual([640, 640]);
    expect(manifest).toMatchObject({ size: 640, style: "photo", name: "Avatar", image: `avatar.${image.ext}` });
    expect(bundle.manifest).toBe(manifest);
    expect(preview).not.toBe(bundle.image);
    expect([preview.width, preview.height]).toEqual([640, 640]);
    preview.close();
    expect(bundle.image.width).toBe(640);
    expect(image.blob.type).toBe(`image/${image.ext}`);
    expect(bundle.landmarks).toHaveLength(956);
    expect(result.tight).toBe(false);
    expect(result.backgroundRemoved).toBe(true);
    const px = bitmapToPixels(bundle.image);
    const nose = pixelAt(px, (bundle.landmarks[NOSE_TIP * 2] ?? 0) * 640, (bundle.landmarks[NOSE_TIP * 2 + 1] ?? 0) * 640);
    SKIN.forEach((v, ch) => expect(Math.abs((nose[ch] ?? 0) - v)).toBeLessThanOrEqual(3));
    expect(nose[3]).toBe(255);
    expect(pixelAt(px, 0, 0)[3]).toBe(0);
  });

  it("skips background removal when asked and keeps a custom name", async () => {
    const { result, steps } = await create({ removeBackground: false, name: "Plain" });
    if (!result.ok) throw new Error("expected ok");
    expect(steps).toEqual(["decode", "detect", "check", "crop", "encode"]);
    expect(result.manifest).toMatchObject({ style: "photo", name: "Plain" });
    expect(result.backgroundRemoved).toBe(false);
    expect(pixelAt(bitmapToPixels(result.bundle.image), 0, 0)[3]).toBe(255);
  });

  it("rejects a photo with two faces after the check step", async () => {
    vi.mocked(detectFaces).mockResolvedValue([photoLandmarks(), photoLandmarks()]);
    const { result, steps } = await create();
    if (result.ok) throw new Error("expected rejection");
    expect(result.reasons[0]?.code).toBe("multipleFaces");
    expect(steps).toEqual(["decode", "detect", "check"]);
  });
});

describe("createAvatarFromPhoto failures", () => {
  it("throws CREATE_FAILED when no 2d canvas context is available", async () => {
    const blob = await photo();
    const getContext = vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);
    try {
      await expect(createAvatarFromPhoto(blob)).rejects.toMatchObject({ name: "AvatarError", code: "CREATE_FAILED" });
    } finally {
      getContext.mockRestore();
    }
  });

  it("passes AvatarErrors from earlier steps through unchanged", async () => {
    const failing = new AvatarError("DETECTION_FAILED", "model failed");
    vi.mocked(detectFaces).mockRejectedValue(failing);
    await expect(createAvatarFromPhoto(await photo())).rejects.toBe(failing);
  });
});

describe("runPixelJob", () => {
  it.each([false, true])("rejects a failing job with CREATE_FAILED (inline %s)", async (inline) => {
    const bad = { kind: "background", px: paintPortrait(64, { backdrop: gradient }), lm640: null } as never;
    await expect(runPixelJob(bad, { inline })).rejects.toMatchObject({ name: "AvatarError", code: "CREATE_FAILED" });
  });

  it("gives identical background results in the worker and inline without touching the input", async () => {
    const input = { kind: "background", px: paintPortrait(640, { backdrop: gradient, noise: 6 }), lm640: fixtureLandmarks() } as const;
    const before = new Uint8ClampedArray(input.px.data);
    const viaWorker = await runPixelJob(input);
    expect(isPixelWorkerReady()).toBe(true);
    const inline = await runPixelJob(input, { inline: true });
    expect(viaWorker.applied).toBe(true);
    expect([viaWorker.applied, viaWorker.residual]).toEqual([inline.applied, inline.residual]);
    expect(sameBytes(viaWorker.pixels.data, inline.pixels.data)).toBe(true);
    expect(sameBytes(input.px.data, before)).toBe(true);
  });
});
