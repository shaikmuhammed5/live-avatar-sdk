export type {
  AudioClock,
  MouthParams,
  VisemeEvent,
  VisemeId,
  VisemeTarget,
  VisemeTimeline,
} from "./types.js";
export { VISEME_TARGETS } from "./targets.js";
export { appendTimeline, normalizeTimeline } from "./timeline.js";
export { fromAzureVisemes } from "./adapters/azure.js";
export { fromElevenLabsAlignment } from "./adapters/elevenlabs.js";
export { fromPhonemes } from "./adapters/phonemes.js";
