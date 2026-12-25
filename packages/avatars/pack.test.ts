import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseManifest } from "live-avatar-sdk";
import { compareIds, parseId } from "./scripts/naming.mjs";

interface StarterEntry {
  readonly id: string;
  readonly region: string;
  readonly gender: "female" | "male";
  readonly variant: number;
  readonly category: "real" | "stylized";
  readonly manifest: string;
}

interface Catalog {
  readonly version: number;
  readonly avatars: readonly StarterEntry[];
}

const ROOT = dirname(fileURLToPath(import.meta.url));
const SOURCE_FILES = readdirSync(join(ROOT, "source", "realistic")).filter((f) => f.endsWith(".webp"));
const SOURCE_COUNT = SOURCE_FILES.length;
const MAX_FAILURES = 6;
const CROP = 640;
const THUMB = 256;

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const catalog = (): Catalog => readJson(join(ROOT, "catalog.json")) as Catalog;

interface Dimensions {
  readonly width: number;
  readonly height: number;
}

function webpDimensions(b: Buffer): Dimensions {
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") throw new Error("not a WebP file");
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  throw new Error(`unknown WebP chunk ${kind}`);
}

function pngDimensions(b: Buffer): Dimensions {
  if (b.toString("ascii", 1, 4) !== "PNG" || b.toString("ascii", 12, 16) !== "IHDR") throw new Error("not a PNG file");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function imageDimensions(path: string): Dimensions {
  const bytes = readFileSync(path);
  return path.endsWith(".webp") ? webpDimensions(bytes) : pngDimensions(bytes);
}

describe("starter pack", () => {
  it("names every source portrait with a valid id", () => {
    expect(SOURCE_COUNT).toBeGreaterThan(0);
    for (const f of SOURCE_FILES) expect(() => parseId(f.replace(/\.webp$/, "")), f).not.toThrow();
  });

  it("stores every source portrait as lossless WebP", () => {
    const dir = join(ROOT, "source", "realistic");
    expect(readdirSync(dir).filter((f) => !f.endsWith(".webp"))).toEqual([]);
    for (const f of SOURCE_FILES) expect(readFileSync(join(dir, f)).includes("VP8L"), f).toBe(true);
  });

  it("has a version 1 catalog missing at most MAX_FAILURES source portraits", () => {
    const { version, avatars } = catalog();
    expect(version).toBe(1);
    expect(avatars.length).toBeGreaterThanOrEqual(SOURCE_COUNT - MAX_FAILURES);
    expect(avatars.length).toBeLessThanOrEqual(SOURCE_COUNT);
  });

  it("lists unique ids sorted ascending", () => {
    const ids = catalog().avatars.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort(compareIds));
  });

  it("derives region, gender and variant from the {code}-{f|m}-{n} id", () => {
    for (const a of catalog().avatars) {
      const { category, ...rest } = a;
      expect(rest, a.id).toEqual(parseId(a.id));
      expect(["real", "stylized"], a.id).toContain(category);
    }
  });

  it("has a valid 640 photo manifest and a 640x640 image for every entry", () => {
    for (const a of catalog().avatars) {
      const manifestPath = join(ROOT, a.manifest);
      expect(existsSync(manifestPath), a.manifest).toBe(true);
      const manifest = parseManifest(readJson(manifestPath));
      expect(manifest.size, a.id).toBe(CROP);
      expect(manifest.style, a.id).toBe("photo");
      expect(manifest.image, a.id).toMatch(/^avatar\.(webp|png)$/);
      const imagePath = join(dirname(manifestPath), manifest.image);
      expect(existsSync(imagePath), imagePath).toBe(true);
      expect(imageDimensions(imagePath), a.id).toEqual({ width: CROP, height: CROP });
    }
  });

  it("marks exactly the ids in source/stylized.json as stylized", () => {
    const stylized = new Set((readJson(join(ROOT, "source", "stylized.json")) as { stylized: string[] }).stylized);
    for (const a of catalog().avatars) expect(a.category, a.id).toBe(stylized.has(a.id) ? "stylized" : "real");
    expect(catalog().avatars.some((a) => a.category === "real")).toBe(true);
  });

  it("has a square THUMB-pixel WebP thumbnail beside every avatar", () => {
    for (const a of catalog().avatars) {
      const thumbPath = join(ROOT, "realistic", a.id, "thumb.webp");
      expect(existsSync(thumbPath), thumbPath).toBe(true);
      expect(imageDimensions(thumbPath), a.id).toEqual({ width: THUMB, height: THUMB });
    }
  });
});
