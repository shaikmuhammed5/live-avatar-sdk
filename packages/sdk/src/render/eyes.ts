import type { Rig } from "../face/rig.js";
import type { FaceParams } from "../face/params.js";
import { LEFT_EYE, RIGHT_EYE, type EyeIndices } from "../face/indices.js";

export type EyeTransform = readonly [number, number, number, number, number, number];

export interface EyeOverlay {
  readonly visible: boolean;
  readonly loop: Float32Array;
  readonly dx: number;
  readonly dy: number;
  /** Similarity (canvas setTransform order a, b, c, d, e, f) mapping rest px to deformed px; dx/dy apply before it, in rest px. */
  readonly transform: EyeTransform;
}

const GAZE_GAIN = 0.12;
const MIN_OPEN_RATIO = 0.05;
const MIN_SHIFT_PX = 0.05;

function loopIds(eye: EyeIndices): readonly number[] {
  return [eye.outer, ...eye.upper, eye.inner, ...[...eye.lower].reverse()];
}

function readLoop(verts: Float32Array, ids: readonly number[]): Float32Array {
  const out = new Float32Array(ids.length * 2);
  ids.forEach((id, k) => {
    out[k * 2] = verts[id * 2] ?? 0;
    out[k * 2 + 1] = verts[id * 2 + 1] ?? 0;
  });
  return out;
}

function polygonArea(pts: Float32Array): number {
  const n = pts.length / 2;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    sum += (pts[i * 2] ?? 0) * (pts[j * 2 + 1] ?? 0) - (pts[j * 2] ?? 0) * (pts[i * 2 + 1] ?? 0);
  }
  return Math.abs(sum) / 2;
}

function cornerSimilarity(rest: Float32Array, verts: Float32Array, eye: EyeIndices): EyeTransform {
  const [r0x, r0y] = [rest[eye.outer * 2] ?? 0, rest[eye.outer * 2 + 1] ?? 0];
  const [q0x, q0y] = [verts[eye.outer * 2] ?? 0, verts[eye.outer * 2 + 1] ?? 0];
  const [wx, wy] = [(rest[eye.inner * 2] ?? 0) - r0x, (rest[eye.inner * 2 + 1] ?? 0) - r0y];
  const [ux, uy] = [(verts[eye.inner * 2] ?? 0) - q0x, (verts[eye.inner * 2 + 1] ?? 0) - q0y];
  const len2 = wx * wx + wy * wy;
  if (len2 === 0) return Object.freeze([1, 0, 0, 1, q0x - r0x, q0y - r0y] as const);
  const p = (ux * wx + uy * wy) / len2;
  const q = (uy * wx - ux * wy) / len2;
  return Object.freeze([p, q, -q, p, q0x - (p * r0x - q * r0y), q0y - (q * r0x + p * r0y)] as const);
}

function buildOverlay(rig: Rig, verts: Float32Array, p: FaceParams, eye: EyeIndices): EyeOverlay {
  const ids = loopIds(eye);
  const loop = readLoop(verts, ids);
  const rest = readLoop(rig.positions, ids);
  const width = Math.hypot(
    (rig.positions[eye.outer * 2] ?? 0) - (rig.positions[eye.inner * 2] ?? 0),
    (rig.positions[eye.outer * 2 + 1] ?? 0) - (rig.positions[eye.inner * 2 + 1] ?? 0),
  );
  const dx = p.gazeX * GAZE_GAIN * width;
  const dy = p.gazeY * GAZE_GAIN * width;
  const isOpen = polygonArea(loop) >= MIN_OPEN_RATIO * polygonArea(rest);
  const isShifted = Math.abs(dx) >= MIN_SHIFT_PX || Math.abs(dy) >= MIN_SHIFT_PX;
  const transform = cornerSimilarity(rig.positions, verts, eye);
  return Object.freeze({ visible: isOpen && isShifted, loop, dx, dy, transform });
}

export function buildEyeOverlays(rig: Rig, verts: Float32Array, p: FaceParams): readonly [EyeOverlay, EyeOverlay] {
  return Object.freeze([buildOverlay(rig, verts, p, RIGHT_EYE), buildOverlay(rig, verts, p, LEFT_EYE)] as const);
}
