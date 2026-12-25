import type { FaceParams } from "../src/face/params";
import type { VisemeTarget } from "../src/visemes/types";

/** Mouth fields a viseme produces at full viseme mode for a given audio jaw, as mixMouth does at runtime. */
export function visemeFaceParams(target: VisemeTarget, audioJaw: number): Partial<FaceParams> {
  return {
    jawOpen: Math.min(audioJaw, target.jawOpenMax),
    mouthWide: target.mouthWide,
    mouthRound: target.mouthRound,
    lipPress: target.lipPress,
    tongueUp: target.tongueUp,
  };
}
