import { CANONICAL_VERTICES } from "../face/topology-data";
import {
  FACE_OVAL,
  LEFT_EYE,
  LIPS_INNER_LOWER,
  LIPS_INNER_UPPER,
  LIPS_OUTER_LOWER,
  LIPS_OUTER_UPPER,
  RIGHT_EYE,
  type EyeIndices,
} from "../face/indices";
import { LANDMARK_FLOATS } from "../core/landmarks-codec";

const MESH_COUNT = 468;
const INTER_EYE = 0.148;
const ANCHOR_X = 0.5;
const ANCHOR_Y = 0.522;
const IRIS_RADIUS_RATIO = 0.2;
const IRIS_RING_ANGLES = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
const MOUTH_CORNER_IDS = [61, 291] as const;

type Point = readonly [number, number];

function projectCanonical(): Float32Array {
  const out = new Float32Array(LANDMARK_FLOATS);
  for (let i = 0; i < MESH_COUNT; i += 1) {
    out[i * 2] = CANONICAL_VERTICES[i * 3] ?? 0;
    out[i * 2 + 1] = -(CANONICAL_VERTICES[i * 3 + 1] ?? 0);
  }
  return out;
}

const at = (pts: Float32Array, i: number): Point => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const mid = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const gap = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function eyeContour(eye: EyeIndices): readonly number[] {
  return [eye.outer, eye.inner, ...eye.upper, ...eye.lower];
}

function centroid(pts: Float32Array, ids: readonly number[]): Point {
  const sum = ids.reduce<Point>((acc, id) => [acc[0] + at(pts, id)[0], acc[1] + at(pts, id)[1]], [0, 0]);
  return [sum[0] / ids.length, sum[1] / ids.length];
}

function placeIris(pts: Float32Array, eye: EyeIndices): void {
  const [centreId, ...ringIds] = eye.iris;
  const centre = centroid(pts, eyeContour(eye));
  const radius = IRIS_RADIUS_RATIO * gap(at(pts, eye.outer), at(pts, eye.inner));
  pts.set(centre, (centreId ?? 0) * 2);
  ringIds.forEach((id, k) => {
    const angle = IRIS_RING_ANGLES[k] ?? 0;
    pts.set([centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle)], id * 2);
  });
}

function similarity(pts: Float32Array): void {
  const eyeMid = mid(at(pts, RIGHT_EYE.iris[0] ?? 0), at(pts, LEFT_EYE.iris[0] ?? 0));
  const mouthMid = mid(at(pts, MOUTH_CORNER_IDS[0]), at(pts, MOUTH_CORNER_IDS[1]));
  const anchor = mid(eyeMid, mouthMid);
  const scale = INTER_EYE / gap(at(pts, RIGHT_EYE.iris[0] ?? 0), at(pts, LEFT_EYE.iris[0] ?? 0));
  for (let i = 0; i < pts.length; i += 2) {
    pts[i] = ANCHOR_X + ((pts[i] ?? 0) - anchor[0]) * scale;
    pts[i + 1] = ANCHOR_Y + ((pts[i + 1] ?? 0) - anchor[1]) * scale;
  }
}

export function fixtureLandmarks(): Float32Array {
  const pts = projectCanonical();
  placeIris(pts, RIGHT_EYE);
  placeIris(pts, LEFT_EYE);
  similarity(pts);
  return pts;
}

function tracePath(ctx: OffscreenCanvasRenderingContext2D, pts: Float32Array, ids: readonly number[], size: number): void {
  ids.forEach((id, k) => {
    const [x, y] = at(pts, id);
    if (k === 0) ctx.moveTo(x * size, y * size);
    else ctx.lineTo(x * size, y * size);
  });
  ctx.closePath();
}

function fillPath(
  ctx: OffscreenCanvasRenderingContext2D,
  pts: Float32Array,
  ids: readonly number[],
  size: number,
  color: string,
): void {
  ctx.beginPath();
  tracePath(ctx, pts, ids, size);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawEye(ctx: OffscreenCanvasRenderingContext2D, pts: Float32Array, eye: EyeIndices, size: number): void {
  const ring = [...eye.upper, ...[...eye.lower].reverse()];
  fillPath(ctx, pts, ring, size, "#f4f1ec");
  const [cx, cy] = at(pts, eye.iris[0] ?? 0);
  const irisRadius = IRIS_RADIUS_RATIO * gap(at(pts, eye.outer), at(pts, eye.inner)) * size;
  ctx.save();
  ctx.beginPath();
  tracePath(ctx, pts, ring, size);
  ctx.clip();
  ctx.beginPath();
  ctx.arc(cx * size, cy * size, irisRadius, 0, Math.PI * 2);
  ctx.fillStyle = "#2a1c14";
  ctx.fill();
  ctx.restore();
}

export function fixtureTexture(size: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  const pts = fixtureLandmarks();
  ctx.fillStyle = "#6e7f8f";
  ctx.fillRect(0, 0, size, size);
  fillPath(ctx, pts, FACE_OVAL, size, "#d9a782");
  fillPath(ctx, pts, [...LIPS_OUTER_UPPER, ...[...LIPS_OUTER_LOWER].reverse()], size, "#b04a5a");
  fillPath(ctx, pts, [...LIPS_INNER_UPPER, ...[...LIPS_INNER_LOWER].reverse()], size, "#5a1f2a");
  drawEye(ctx, pts, RIGHT_EYE, size);
  drawEye(ctx, pts, LEFT_EYE, size);
  return canvas;
}
