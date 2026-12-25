import { avatarManifestUrl } from "live-avatar-sdk";

/** Avatar base URL with exactly the trailing slash that `realistic/<id>/...` paths are appended to. */
export function normalizeBase(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

/** The full portrait that sits beside an avatar's manifest; the pack folder is named without the category. */
export function portraitUrl(id: string, base: string): string {
  return avatarManifestUrl(id, base).replace(/avatar\.json$/, "avatar.webp");
}
