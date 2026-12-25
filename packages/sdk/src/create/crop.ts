import { AvatarError } from "../core/errors.js";
import { LEFT_EYE, MOUTH_CORNERS, RIGHT_EYE } from "../face/indices.js";

export const CROP_SIZE = 640;

const TARGET_INTER_EYE = 0.148;
const TARGET_EYE_MOUTH = 0.146;
const ANCHOR_X = 0.5;
const ANCHOR_Y = 0.522;
const TIGHT_MARGIN = 0.2;
const RIGHT_IRIS = RIGHT_EYE.iris[0] ?? 468;
const LEFT_IRIS = LEFT_EYE.iris[0] ?? 473;
const [MOUTH_RIGHT = 61, MOUTH_LEFT = 291] = MOUTH_CORNERS;

export interface Crop {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
  readonly tight: boolean;
}

type Point = readonly [number, number];

const pointPx = (lm: Float32Array, id: number, w: number, h: number): Point => [
  (lm[id * 2] ?? 0) * w,
  (lm[id * 2 + 1] ?? 0) * h,
];
const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function isTight(scale: number, tx: number, ty: number, width: number, height: number): boolean {
  const margin = TIGHT_MARGIN * CROP_SIZE;
  return (
    tx > margin ||
    ty > margin ||
    width * scale + tx < CROP_SIZE - margin ||
    height * scale + ty < CROP_SIZE - margin
  );
}

export function computeCrop(lm: Float32Array, width: number, height: number): Crop {
  const rightIris = pointPx(lm, RIGHT_IRIS, width, height);
  const leftIris = pointPx(lm, LEFT_IRIS, width, height);
  const eyeMid = midpoint(rightIris, leftIris);
  const mouthMid = midpoint(pointPx(lm, MOUTH_RIGHT, width, height), pointPx(lm, MOUTH_LEFT, width, height));
  const interEye = distance(rightIris, leftIris);
  const eyeMouth = distance(eyeMid, mouthMid);
  if (!(interEye > 0) || !(eyeMouth > 0)) {
    throw new AvatarError("INVALID_INPUT", "face landmarks are degenerate, cannot compute a crop");
  }
  const scale = (CROP_SIZE * (TARGET_INTER_EYE / interEye + TARGET_EYE_MOUTH / eyeMouth)) / 2;
  const anchor = midpoint(eyeMid, mouthMid);
  const tx = ANCHOR_X * CROP_SIZE - anchor[0] * scale;
  const ty = ANCHOR_Y * CROP_SIZE - anchor[1] * scale;
  return Object.freeze({ scale, tx, ty, tight: isTight(scale, tx, ty, width, height) });
}

export function remapLandmarks(lm: Float32Array, width: number, height: number, crop: Crop): Float32Array {
  const out = new Float32Array(lm.length);
  for (let i = 0; i < lm.length; i += 2) {
    out[i] = ((lm[i] ?? 0) * width * crop.scale + crop.tx) / CROP_SIZE;
    out[i + 1] = ((lm[i + 1] ?? 0) * height * crop.scale + crop.ty) / CROP_SIZE;
  }
  return out;
}
