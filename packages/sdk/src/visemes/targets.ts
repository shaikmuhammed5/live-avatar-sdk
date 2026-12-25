import type { VisemeId, VisemeTarget } from "./types.js";

const target = (
  mouthWide: number,
  mouthRound: number,
  lipPress: number,
  jawOpenMax: number,
  tongueUp: number,
): VisemeTarget => Object.freeze({ mouthWide, mouthRound, lipPress, jawOpenMax, tongueUp });

/** jawOpenMax caps the audio jaw (syllable peaks near 0.46 on real speech): vowels sit near that peak, consonants stay narrow, aa is uncapped. */
export const VISEME_TARGETS: Readonly<Record<VisemeId, VisemeTarget>> = Object.freeze({
  sil: target(0, 0, 0, 0.06, 0),
  PP: target(0.1, 0.1, 1, 0, 0),
  FF: target(0.4, 0, 0.6, 0.17, 0),
  TH: target(0.4, 0, 0, 0.17, 1),
  DD: target(0.4, 0.1, 0, 0.22, 0.8),
  kk: target(0.3, 0.1, 0, 0.22, 0.2),
  CH: target(0.2, 0.5, 0.1, 0.17, 0.2),
  SS: target(0.6, 0, 0, 0.11, 0.3),
  nn: target(0.3, 0.1, 0, 0.17, 0.6),
  RR: target(0.2, 0.5, 0, 0.22, 0.1),
  aa: target(0.3, 0.1, 0, 1, 0),
  E: target(0.7, 0, 0, 0.4, 0.1),
  ih: target(0.8, 0, 0, 0.3, 0.1),
  oh: target(0.1, 0.8, 0, 0.45, 0),
  ou: target(0, 1, 0, 0.3, 0),
});
