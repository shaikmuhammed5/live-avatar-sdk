import type { AvatarCategory, AvatarFilter, AvatarGender, AvatarRegion } from "live-avatar-sdk";

export interface StudioFilter {
  readonly gender: AvatarGender | "all";
  readonly region: AvatarRegion | "all";
  readonly category: AvatarCategory | "all";
}

export const REGION_ORDER: readonly AvatarRegion[] = Object.freeze(["af", "as", "eu", "na", "sa", "oc"]);

export function toAvatarFilter(f: StudioFilter): AvatarFilter {
  return {
    ...(f.gender === "all" ? {} : { gender: f.gender }),
    ...(f.region === "all" ? {} : { region: f.region }),
    ...(f.category === "all" ? {} : { category: f.category }),
  };
}
