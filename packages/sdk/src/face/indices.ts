export const LIPS_INNER_UPPER: readonly number[] = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
export const LIPS_INNER_LOWER: readonly number[] = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308];
export const LIPS_OUTER_UPPER: readonly number[] = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
export const LIPS_OUTER_LOWER: readonly number[] = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291];

export const FACE_OVAL: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150,
  136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export interface EyeIndices {
  readonly outer: number;
  readonly inner: number;
  readonly upper: readonly number[];
  readonly lower: readonly number[];
  readonly iris: readonly number[];
}

export const RIGHT_EYE: EyeIndices = {
  outer: 33,
  inner: 133,
  upper: [246, 161, 160, 159, 158, 157, 173],
  lower: [7, 163, 144, 145, 153, 154, 155],
  iris: [468, 469, 470, 471, 472],
};

export const LEFT_EYE: EyeIndices = {
  outer: 263,
  inner: 362,
  upper: [466, 388, 387, 386, 385, 384, 398],
  lower: [249, 390, 373, 374, 380, 381, 382],
  iris: [473, 474, 475, 476, 477],
};

export const RIGHT_BROW: readonly number[] = [70, 63, 105, 66, 107];
export const LEFT_BROW: readonly number[] = [300, 293, 334, 296, 336];

export const MOUTH_CORNERS: readonly number[] = [61, 291];
export const INNER_LIP_MID: readonly number[] = [13, 14];
export const NOSE_TIP = 1;
/** Lowest points of the nose: its base and the underside of both nostrils. */
export const NOSE_BASE: readonly number[] = [2, 97, 98, 326, 327];
export const CHIN = 152;
export const FOREHEAD = 10;
export const CHEEK_EDGES: readonly number[] = [234, 454];

export const LIP_COLOR_PAIRS: readonly (readonly [number, number])[] = [
  [178, 181],
  [87, 84],
  [14, 17],
  [317, 314],
  [402, 405],
];
