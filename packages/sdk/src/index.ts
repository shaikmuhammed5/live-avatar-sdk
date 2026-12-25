export { AvatarError } from "./core/errors.js";
export type { AvatarErrorCode } from "./core/errors.js";
export { loadAvatar, parseManifest } from "./core/bundle.js";
export type { AvatarBundle, AvatarManifest, AvatarStyle, LoadAvatarOptions } from "./core/bundle.js";
export { DEFAULT_BEHAVIOR } from "./motion/behavior.js";
export type { BehaviorOptions, BehaviorOverrides } from "./motion/behavior.js";
export type { AudioTuning } from "./audio/features.js";
export type { ConversationState } from "./motion/state.js";
export type { AudioClock, VisemeEvent, VisemeId, VisemeTimeline } from "./visemes/types.js";
export type { AudioSourceInput } from "./audio/tap.js";
export { createAvatar } from "./runtime/avatar.js";
export type {
  AvatarEvent,
  AvatarEventMap,
  AvatarSource,
  CreateAvatarOptions,
  LiveAvatar,
  LiveAvatarHandle,
  RendererFallbackDetail,
} from "./runtime/avatar.js";
export { CATEGORY_NAMES, DEFAULT_AVATAR_BASE, REGION_NAMES, avatarManifestUrl, avatarThumbnailUrl, getAvatarInfo, isAvatarId, listAvatars } from "./catalog/index.js";
export type { AvatarCategory, AvatarFilter, AvatarGender, AvatarInfo, AvatarRegion } from "./catalog/index.js";
