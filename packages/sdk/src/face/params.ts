export interface FaceParams {
  readonly jawOpen: number;
  readonly mouthWide: number;
  readonly mouthRound: number;
  readonly lipPress: number;
  readonly tongueUp: number;
  readonly smile: number;
  readonly lidCloseR: number;
  readonly lidCloseL: number;
  readonly gazeX: number;
  readonly gazeY: number;
  readonly brow: number;
  readonly headTilt: number;
  readonly headNod: number;
  readonly headLean: number;
}

export const NEUTRAL_PARAMS: FaceParams = Object.freeze({
  jawOpen: 0,
  mouthWide: 0,
  mouthRound: 0,
  lipPress: 0,
  tongueUp: 0,
  smile: 0,
  lidCloseR: 0,
  lidCloseL: 0,
  gazeX: 0,
  gazeY: 0,
  brow: 0,
  headTilt: 0,
  headNod: 0,
  headLean: 0,
});
