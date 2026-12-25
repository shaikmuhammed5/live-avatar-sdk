import { AvatarError } from "../../core/errors.js";
import { normalizeTimeline } from "../timeline.js";
import type { VisemeId, VisemeTimeline } from "../types.js";
import { mergeConsecutive } from "./merge.js";

const TICKS_PER_SECOND = 1e7;

const AZURE_VISEMES: readonly VisemeId[] = [
  "sil", "aa", "aa", "oh", "E", "RR", "ih", "ou", "oh", "aa", "oh",
  "aa", "kk", "RR", "nn", "SS", "CH", "TH", "FF", "DD", "kk", "PP",
];

function toViseme(visemeId: number): VisemeId {
  const viseme = Number.isInteger(visemeId) ? AZURE_VISEMES[visemeId] : undefined;
  if (viseme === undefined) throw new AvatarError("INVALID_INPUT", `Azure visemeId out of range 0-21: ${visemeId}`);
  return viseme;
}

export function fromAzureVisemes(
  events: readonly { visemeId: number; audioOffset: number }[],
): VisemeTimeline {
  const mapped = events.map((e) => ({ t: e.audioOffset / TICKS_PER_SECOND, viseme: toViseme(e.visemeId) }));
  return normalizeTimeline(mergeConsecutive(mapped));
}
