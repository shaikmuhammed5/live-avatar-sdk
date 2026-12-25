import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AVATAR_IDS, STYLIZED_AVATAR_IDS, PACK_NAME, PACK_VERSION } from "./data.js";
import { CATEGORY_NAMES, DEFAULT_AVATAR_BASE, avatarManifestUrl, avatarThumbnailUrl, getAvatarInfo, isAvatarId, listAvatars } from "./index.js";
import type { AvatarCategory, AvatarGender, AvatarRegion } from "./index.js";

const PACK_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../avatars");
const readPackJson = (name: string): { readonly version: unknown; readonly avatars?: readonly { readonly id: string; readonly category?: string }[] } =>
  JSON.parse(readFileSync(join(PACK_DIR, name), "utf8"));

describe("avatar catalog", () => {
  it("lists all 77 avatars in catalog order", () => {
    const all = listAvatars();
    expect(all).toHaveLength(77);
    expect(Object.isFrozen(all)).toBe(true);
    expect(Object.isFrozen(all[0])).toBe(true);
    expect(all[0]).toEqual({ id: "stylized-af-f-1", name: "Africa Female 1", gender: "female", region: "af", regionName: "Africa", variant: 1, category: "stylized" });
  });

  it("filters by gender, region and both", () => {
    expect(listAvatars({ gender: "female" })).toHaveLength(48);
    expect(listAvatars({ region: "af", gender: "female" }).map((a) => a.id)).toEqual([
      "stylized-af-f-1", "stylized-af-f-2", "stylized-af-f-3", "real-af-f-4", "real-af-f-8", "real-af-f-9", "real-af-f-10",
    ]);
    expect(listAvatars({ gender: "male", region: "eu" })).toHaveLength(9);
    expect(listAvatars({ region: "na" })).toEqual([]);
  });

  it("splits the catalog into real and stylized avatars", () => {
    expect(CATEGORY_NAMES).toEqual({ real: "Real", stylized: "Stylized" });
    expect(listAvatars({ category: "stylized" })).toHaveLength(54);
    expect(listAvatars({ category: "real" })).toHaveLength(23);
    expect(getAvatarInfo("af-f-4")?.category).toBe("real");
    expect(listAvatars({ category: "real", region: "sa" })).toEqual([]);
    expect(() => listAvatars({ category: "toon" as AvatarCategory })).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("puts the category at the front of every id", () => {
    for (const a of listAvatars()) expect(a.id.startsWith(`${a.category}-`)).toBe(true);
    expect(getAvatarInfo("real-as-f-13")).toMatchObject({ id: "real-as-f-13", category: "real", region: "as", variant: 13 });
    expect(getAvatarInfo("stylized-eu-m-3")?.category).toBe("stylized");
  });

  it("still resolves the old ids without a category, to the same avatar", () => {
    expect(getAvatarInfo("as-f-13")).toBe(getAvatarInfo("real-as-f-13"));
    expect(getAvatarInfo("eu-m-3")?.id).toBe("stylized-eu-m-3");
    expect(avatarManifestUrl("as-f-13")).toBe(avatarManifestUrl("real-as-f-13"));
  });

  it("does not resolve an id whose category is wrong", () => {
    expect(isAvatarId("stylized-as-f-13")).toBe(true);
    expect(getAvatarInfo("stylized-as-f-13")).toBeUndefined();
    expect(() => avatarManifestUrl("stylized-as-f-13")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    expect(isAvatarId("toon-as-f-1")).toBe(false);
  });

  it("rejects an unknown filter value with INVALID_INPUT", () => {
    expect(() => listAvatars({ region: "xx" as AvatarRegion })).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    expect(() => listAvatars({ gender: "f" as AvatarGender })).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("builds manifest URLs on the CDN or a custom base", () => {
    expect(avatarManifestUrl("stylized-eu-m-3")).toBe("https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/realistic/eu-m-3/avatar.json");
    expect(avatarManifestUrl("eu-m-3", "/avatars")).toBe("/avatars/realistic/eu-m-3/avatar.json");
    expect(avatarManifestUrl("eu-m-3", "/avatars/")).toBe("/avatars/realistic/eu-m-3/avatar.json");
    expect(() => avatarManifestUrl("as-f-99")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("builds thumbnail URLs beside each manifest", () => {
    expect(avatarThumbnailUrl("real-af-f-10")).toBe("https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/realistic/af-f-10/thumb.webp");
    expect(avatarThumbnailUrl("af-f-10", "/avatars")).toBe("/avatars/realistic/af-f-10/thumb.webp");
    expect(() => avatarThumbnailUrl("as-f-99")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    expect(() => avatarThumbnailUrl("af-f-10", " ")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("rejects an empty or whitespace-only base with INVALID_INPUT", () => {
    expect(() => avatarManifestUrl("eu-m-3", "")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    expect(() => avatarManifestUrl("eu-m-3", "  ")).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });

  it("exposes the default CDN base for the pinned pack version", () => {
    expect(DEFAULT_AVATAR_BASE).toBe("https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/");
    expect(DEFAULT_AVATAR_BASE).toBe(`https://cdn.jsdelivr.net/npm/${PACK_NAME}@${PACK_VERSION}/`);
  });

  it("knows ids by pattern and by catalog", () => {
    expect(isAvatarId("as-f-99")).toBe(true);
    expect(getAvatarInfo("as-f-99")).toBeUndefined();
    expect(isAvatarId("./as-f-1/avatar.json")).toBe(false);
    expect(getAvatarInfo("stylized-as-f-1")?.name).toBe("Asia Female 1");
  });

  it("matches the avatar pack catalog and version (run gen:catalog if this fails)", () => {
    const catalog = readPackJson("catalog.json");
    const pack = readPackJson("package.json");
    expect(AVATAR_IDS).toEqual(catalog.avatars?.map((a) => a.id));
    expect([...STYLIZED_AVATAR_IDS]).toEqual(catalog.avatars?.filter((a) => a.category === "stylized").map((a) => a.id));
    expect(Object.isFrozen(AVATAR_IDS)).toBe(true);
    expect(PACK_VERSION).toBe(pack.version);
  });
});
