import { AvatarError } from "../core/errors.js";
import { AVATAR_IDS, STYLIZED_AVATAR_IDS, PACK_NAME, PACK_VERSION } from "./data.js";

export type AvatarRegion = "af" | "as" | "eu" | "na" | "oc" | "sa";
export type AvatarGender = "female" | "male";
/** "real": photoreal portraits; "stylized": semi-realistic 3D characters. */
export type AvatarCategory = "real" | "stylized";

export interface AvatarInfo {
  /** "<category>-<region>-<gender>-<n>", e.g. "real-as-f-13". The same id without the category still resolves. */
  readonly id: string;
  readonly name: string;
  readonly gender: AvatarGender;
  readonly region: AvatarRegion;
  readonly regionName: string;
  readonly variant: number;
  readonly category: AvatarCategory;
}

export interface AvatarFilter {
  readonly gender?: AvatarGender;
  readonly region?: AvatarRegion;
  readonly category?: AvatarCategory;
}

export const REGION_NAMES: Readonly<Record<AvatarRegion, string>> = Object.freeze({
  af: "Africa",
  as: "Asia",
  eu: "Europe",
  na: "North America",
  oc: "Oceania",
  sa: "South America",
});

export const CATEGORY_NAMES: Readonly<Record<AvatarCategory, string>> = Object.freeze({ real: "Real", stylized: "Stylized" });

export const DEFAULT_AVATAR_BASE = `https://cdn.jsdelivr.net/npm/${PACK_NAME}@${PACK_VERSION}/`;

const ID_PATTERN = /^(?:(real|stylized)-)?((af|as|eu|na|oc|sa)-(f|m)-([1-9]\d*))$/;
const GENDERS: Readonly<Record<string, AvatarGender>> = { f: "female", m: "male" };

/** `packId` is the pack's folder name ("as-f-13"); the public id adds the category in front. */
const toInfo = (packId: string): AvatarInfo | undefined => {
  const match = ID_PATTERN.exec(packId);
  if (!match || match[1]) return undefined;
  const region = match[3] as AvatarRegion;
  const gender = GENDERS[match[4] as string] as AvatarGender;
  const variant = Number(match[5]);
  const regionName = REGION_NAMES[region];
  const label = gender === "female" ? "Female" : "Male";
  const category: AvatarCategory = STYLIZED_AVATAR_IDS.has(packId) ? "stylized" : "real";
  const id = `${category}-${packId}`;
  return Object.freeze({ id, name: `${regionName} ${label} ${variant}`, gender, region, regionName, variant, category });
};

const ALL: readonly AvatarInfo[] = Object.freeze(
  AVATAR_IDS.flatMap((id) => {
    const info = toInfo(id);
    return info ? [info] : [];
  }),
);
/** Both the category id and the old pack id map to the same entry. */
const BY_ID: ReadonlyMap<string, AvatarInfo> = new Map(
  ALL.flatMap((info) => [[info.id, info], [packIdOf(info), info]] as const),
);

function packIdOf(info: AvatarInfo): string {
  return info.id.slice(info.category.length + 1);
}

const isRegion = (value: unknown): value is AvatarRegion => typeof value === "string" && Object.hasOwn(REGION_NAMES, value);
const isGender = (value: unknown): value is AvatarGender => value === "female" || value === "male";
const isCategory = (value: unknown): value is AvatarCategory => typeof value === "string" && Object.hasOwn(CATEGORY_NAMES, value);

/** Built-in avatars in catalog order, optionally narrowed by gender, region and/or category. */
export function listAvatars(filter: AvatarFilter = {}): readonly AvatarInfo[] {
  const { gender, region, category } = filter;
  if (gender !== undefined && !isGender(gender)) {
    throw new AvatarError("INVALID_INPUT", `Unknown gender filter "${String(gender)}"; expected "female" or "male".`);
  }
  if (region !== undefined && !isRegion(region)) {
    throw new AvatarError("INVALID_INPUT", `Unknown region filter "${String(region)}"; expected one of ${Object.keys(REGION_NAMES).join(", ")}.`);
  }
  if (category !== undefined && !isCategory(category)) {
    throw new AvatarError("INVALID_INPUT", `Unknown category filter "${String(category)}"; expected "real" or "stylized".`);
  }
  if (gender === undefined && region === undefined && category === undefined) return ALL;
  return Object.freeze(
    ALL.filter(
      (a) =>
        (gender === undefined || a.gender === gender) &&
        (region === undefined || a.region === region) &&
        (category === undefined || a.category === category),
    ),
  );
}

export function getAvatarInfo(id: string): AvatarInfo | undefined {
  return BY_ID.get(id);
}

/** True when `value` looks like a built-in avatar id; says nothing about whether the pack contains it. */
export function isAvatarId(value: string): boolean {
  return ID_PATTERN.test(value);
}

function avatarFileUrl(id: string, file: string, base: string): string {
  const info = BY_ID.get(id);
  if (!info) throw new AvatarError("INVALID_INPUT", `Unknown avatar id "${id}".`);
  if (typeof base !== "string" || base.trim() === "") throw new AvatarError("INVALID_INPUT", "Avatar base must be a non-empty URL.");
  return `${base.endsWith("/") ? base : `${base}/`}realistic/${packIdOf(info)}/${file}`;
}

export function avatarManifestUrl(id: string, base: string = DEFAULT_AVATAR_BASE): string {
  return avatarFileUrl(id, "avatar.json", base);
}

/** A small (256px) WebP preview of a built-in avatar, for pickers and lists; far lighter than the full portrait. */
export function avatarThumbnailUrl(id: string, base: string = DEFAULT_AVATAR_BASE): string {
  return avatarFileUrl(id, "thumb.webp", base);
}
