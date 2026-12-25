import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { AvatarError } from "../core/errors";
import { loadAvatar, parseManifest, type AvatarManifest } from "../core/bundle";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { CROP_SIZE } from "./crop";
import { buildManifest, encodeImage, exportSingleFile, exportZip } from "./export";

const INPUT = {
  name: "Test Avatar",
  style: "photo",
  colors: { lip: "#b5655e", eye: "#f2f2f2" },
  teethVisible: false,
  image: "avatar.webp",
} as const;

function manifest(image = "avatar.webp"): AvatarManifest {
  return buildManifest({ ...INPUT, lm640: fixtureLandmarks(), image });
}

describe("buildManifest", () => {
  it("fills the fixed v1 fields and freezes the result", () => {
    const m = manifest();
    expect(m).toMatchObject({
      format: "live-avatar",
      version: 1,
      size: CROP_SIZE,
      createdWith: "live-avatar-sdk",
      image: "avatar.webp",
    });
    expect(Object.isFrozen(m)).toBe(true);
  });

  it("throws INVALID_MANIFEST for an empty name", () => {
    expect(() => buildManifest({ ...INPUT, name: "", lm640: fixtureLandmarks() })).toThrowError(AvatarError);
  });

  it("throws INVALID_MANIFEST for a malformed colour", () => {
    const bad = { ...INPUT, colors: { lip: "red", eye: "#f2f2f2" }, lm640: fixtureLandmarks() };
    expect(() => buildManifest(bad)).toThrowError(/hex color/);
  });
});

describe("encodeImage", () => {
  it("encodes a canvas as webp when the browser supports it", async () => {
    const { blob, ext } = await encodeImage(fixtureTexture(CROP_SIZE));
    expect(blob.type).toBe(`image/${ext}`);
    expect(["webp", "png"]).toContain(ext);
  });

  it("falls back to png when the encoder returns another type", async () => {
    const calls: string[] = [];
    const canvas = {
      convertToBlob: async (opts: { type: string }) => {
        calls.push(opts.type);
        return new Blob(["x"], { type: "image/png" });
      },
    } as unknown as OffscreenCanvas;
    const { blob, ext } = await encodeImage(canvas);
    expect(ext).toBe("png");
    expect(blob.type).toBe("image/png");
    expect(calls).toEqual(["image/webp", "image/png"]);
  });
});

describe("exportZip", () => {
  it("contains exactly avatar.json and the image", async () => {
    const image = await encodeImage(fixtureTexture(CROP_SIZE));
    const zip = await exportZip(manifest(`avatar.${image.ext}`), image);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["avatar.json", `avatar.${image.ext}`]);
    const parsed = parseManifest(JSON.parse(new TextDecoder().decode(files["avatar.json"])));
    expect(parsed.image).toBe(`avatar.${image.ext}`);
    expect(files[`avatar.${image.ext}`]?.length).toBe(image.blob.size);
  });

  it("rewrites the manifest image to match the exported extension", async () => {
    const image = await encodeImage(fixtureTexture(CROP_SIZE));
    const zip = await exportZip(manifest("something-else.jpg"), image);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    const parsed = parseManifest(JSON.parse(new TextDecoder().decode(files["avatar.json"])));
    expect(parsed.image).toBe(`avatar.${image.ext}`);
  });
});

describe("exportSingleFile", () => {
  it("inlines the image as a data URL that parseManifest accepts and loadAvatar round-trips", async () => {
    const image = await encodeImage(fixtureTexture(CROP_SIZE));
    const single = await exportSingleFile(manifest(), image);
    expect(single.image.startsWith(`data:${image.blob.type};base64,`)).toBe(true);
    expect(parseManifest(JSON.parse(JSON.stringify(single)))).toEqual(single);
    const bundle = await loadAvatar(single);
    expect([bundle.image.width, bundle.image.height]).toEqual([CROP_SIZE, CROP_SIZE]);
    expect(bundle.landmarks.length).toBe(fixtureLandmarks().length);
    bundle.image.close();
  });
});
