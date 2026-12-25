// Type-checks the built declarations the way a NodeNext ESM consumer sees them; every entry must resolve.
import { AvatarError, avatarManifestUrl, createAvatar, listAvatars, type AvatarEventMap, type AvatarInfo, type AudioTuning, type LiveAvatarHandle } from "live-avatar-sdk";
import { LiveAvatar, useLiveAvatar } from "live-avatar-sdk/react";
import { LiveAvatarElement } from "live-avatar-sdk/element";
import { fromAzureVisemes, normalizeTimeline } from "live-avatar-sdk/visemes";

export const entries = [AvatarError, createAvatar, listAvatars, avatarManifestUrl, LiveAvatar, useLiveAvatar, LiveAvatarElement, fromAzureVisemes, normalizeTimeline];

export const avatars: readonly AvatarInfo[] = listAvatars({ gender: "female", region: "as" });
export const manifestUrl: string = avatarManifestUrl("as-f-1");
export const tuning: Partial<AudioTuning> = { gate: 0.2 };
export const code: AvatarError["code"] = "INVALID_INPUT";

export function listen(avatar: LiveAvatarHandle): void {
  avatar.on("statechange", (state: AvatarEventMap["statechange"]) => state satisfies "idle" | "listening" | "talking");
  avatar.on("rendererfallback", (detail) => detail.reason satisfies "context-lost" | "init-failed");
  avatar.on("error", (error) => error.code satisfies AvatarError["code"]);
}

// Each line below must be a type error; if a declaration failed to resolve, the type would be `any` and the directive would fail.
// @ts-expect-error statechange detail is a ConversationState
export const badState: AvatarEventMap["statechange"] = 42;
// @ts-expect-error the region filter is a closed union
export const badRegion = listAvatars({ region: "mars" });
// @ts-expect-error AudioTuning.gate is a number
export const badTuning: Partial<AudioTuning> = { gate: "x" };
// @ts-expect-error visemes adapters return a VisemeTimeline
export const badTimeline: string = normalizeTimeline([]);
// @ts-expect-error the React component takes props
export const badReact: number = LiveAvatar;
// @ts-expect-error the element is a class
export const badElement: number = LiveAvatarElement;
