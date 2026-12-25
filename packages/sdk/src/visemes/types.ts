export type VisemeId =
  | "sil"
  | "PP"
  | "FF"
  | "TH"
  | "DD"
  | "kk"
  | "CH"
  | "SS"
  | "nn"
  | "RR"
  | "aa"
  | "E"
  | "ih"
  | "oh"
  | "ou";

export interface VisemeEvent {
  readonly t: number;
  readonly viseme: VisemeId;
  readonly weight?: number;
}

export type VisemeTimeline = readonly VisemeEvent[];

export type AudioClock = () => number;

export interface VisemeTarget {
  readonly mouthWide: number;
  readonly mouthRound: number;
  readonly lipPress: number;
  readonly jawOpenMax: number;
  readonly tongueUp: number;
}

export interface MouthParams {
  readonly jawOpen: number;
  readonly mouthWide: number;
  readonly mouthRound: number;
  readonly lipPress: number;
  readonly tongueUp: number;
}
