export interface SideCut {
  readonly side: "left" | "right";
  readonly rows: number;
  readonly inset: number;
}
export interface Framing {
  readonly bottomGap: number;
  readonly sideCut: SideCut | undefined;
}
export declare const MAX_BOTTOM_GAP: number;
export declare const SIDE_CUT_ROWS: number;
export declare const SIDE_CUT_INSET: number;
export declare function bottomGap(alpha: Uint8Array, width: number, height: number): number;
export declare function sideCut(alpha: Uint8Array, width: number, height: number): SideCut | undefined;
export declare function framingProblem(framing: Framing): string | undefined;
