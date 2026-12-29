import type { Rig } from "./rig.js";
import type { FaceParams } from "./params.js";
import { INNER_LIP_MID, LEFT_EYE, RIGHT_EYE, type EyeIndices } from "./indices.js";

/** Lower-lip centre travel at jawOpen 1, x mouthWidth (0.56 x the half width); speech peaks near jawOpen 0.5 open the lips about 0.25 x mouthWidth. */
export const JAW_DROP = 0.28;
/** Upper-lip centre lift as a share of JAW_DROP. */
export const UPPER_LIP_LIFT = 0.25;
/** Inward corner slide at jawOpen 1, x mouthWidth. */
export const CORNER_PULL_IN = 0.03;
/** Corner slide at mouthWide 1, x mouthWidth: the widest viseme (ih, 0.8) makes the mouth about 13% wider, as in real speech. */
export const WIDE_PUSH = 0.08;
/** Corner pull at mouthRound 1, x mouthWidth (40% of the half width, reached by visemes; the audio path scales it down). */
export const ROUND_PULL = 0.2;
const ROUND_REACH = 0.5;
const SMILE_LIFT = 0.1;
const SMILE_PUSH = 0.06;
const BROW_LIFT = 0.08;
const LEAN_SCALE = 0.03;
const LID_REFERENCE = 3;
const LIP_TOP = INNER_LIP_MID[0] ?? 0;
const LIP_BOTTOM = INNER_LIP_MID[1] ?? 0;

const xOf = (a: Float32Array, i: number): number => a[i * 2] ?? 0;
const yOf = (a: Float32Array, i: number): number => a[i * 2 + 1] ?? 0;

function addAt(out: Float32Array, k: number, v: number): void {
  out[k] = (out[k] ?? 0) + v;
}

function addVertical(out: Float32Array, weight: Float32Array, distance: number): void {
  if (distance === 0) return;
  for (let i = 0; i < weight.length; i += 1) addAt(out, i * 2 + 1, distance * (weight[i] ?? 0));
}

function addMouthSpread(rig: Rig, weight: Float32Array, push: number, lift: number, out: Float32Array): void {
  if (push === 0 && lift === 0) return;
  const cx = (xOf(rig.positions, LIP_TOP) + xOf(rig.positions, LIP_BOTTOM)) / 2;
  for (let i = 0; i < weight.length; i += 1) {
    const w = weight[i] ?? 0;
    if (w === 0) continue;
    addAt(out, i * 2, Math.sign(xOf(rig.positions, i) - cx) * push * w);
    addAt(out, i * 2 + 1, -lift * w);
  }
}

function addRound(rig: Rig, amount: number, out: Float32Array): void {
  if (amount === 0) return;
  const p = rig.positions;
  const cx = (xOf(p, LIP_TOP) + xOf(p, LIP_BOTTOM)) / 2;
  const cy = (yOf(p, LIP_TOP) + yOf(p, LIP_BOTTOM)) / 2;
  const pull = (ROUND_PULL / ROUND_REACH) * amount;
  const weight = rig.weights.round;
  for (let i = 0; i < weight.length; i += 1) {
    const k = pull * (weight[i] ?? 0);
    if (k === 0) continue;
    addAt(out, i * 2, -k * (xOf(p, i) - cx));
    addAt(out, i * 2 + 1, -k * (yOf(p, i) - cy));
  }
}

function lidTravel(rig: Rig, eye: EyeIndices): number {
  return yOf(rig.positions, eye.lower[LID_REFERENCE] ?? 0) - yOf(rig.positions, eye.upper[LID_REFERENCE] ?? 0);
}

function pressLips(rig: Rig, amount: number, out: Float32Array): void {
  if (amount === 0) return;
  for (let k = 0; k < rig.innerUpper.length; k += 1) {
    const upper = rig.innerUpper[k] ?? 0;
    const lower = rig.innerLower[k] ?? upper;
    if (upper === lower) continue;
    const gap = yOf(out, lower) - yOf(out, upper);
    if (gap > 0) addAt(out, lower * 2 + 1, -amount * gap);
  }
}

/** Head pose (canvas setTransform order) about the pivot: rest px to deformed px for vertices with head weight 1 and no expression. */
export function headAffine(rig: Rig, p: FaceParams, out: Float64Array): Float64Array {
  const scale = 1 + LEAN_SCALE * p.headLean;
  const cosT = Math.cos(p.headTilt);
  const sinT = Math.sin(p.headTilt);
  const squash = Math.cos(p.headNod);
  const [a, b, c, d] = [cosT * scale, sinT * scale, -sinT * scale * squash, cosT * scale * squash];
  const [px, py] = rig.pivot;
  out[0] = a;
  out[1] = b;
  out[2] = c;
  out[3] = d;
  out[4] = px - a * px - c * py;
  out[5] = py - b * px - d * py;
  return out;
}

const pose = new Float64Array(6);

function applyHead(rig: Rig, p: FaceParams, out: Float32Array): void {
  if (p.headTilt === 0 && p.headNod === 0 && p.headLean === 0) return;
  headAffine(rig, p, pose);
  const m00 = (pose[0] ?? 1) - 1;
  const m01 = pose[2] ?? 0;
  const m10 = pose[1] ?? 0;
  const m11 = (pose[3] ?? 1) - 1;
  const px = rig.pivot[0];
  const py = rig.pivot[1];
  const head = rig.weights.head;
  for (let i = 0; i < head.length; i += 1) {
    const w = head[i] ?? 0;
    if (w === 0) continue;
    const dx = xOf(out, i) - px;
    const dy = yOf(out, i) - py;
    addAt(out, i * 2, w * (m00 * dx + m01 * dy));
    addAt(out, i * 2 + 1, w * (m10 * dx + m11 * dy));
  }
}

export function deformRig(rig: Rig, p: FaceParams, out: Float32Array): Float32Array {
  if (out.length !== rig.vertexCount * 2) throw new RangeError(`out must hold ${rig.vertexCount * 2} floats`);
  const w = rig.weights;
  const mouth = rig.mouthWidth;
  out.set(rig.positions);
  addVertical(out, w.jaw, JAW_DROP * mouth * p.jawOpen);
  addVertical(out, w.lipLift, -UPPER_LIP_LIFT * JAW_DROP * mouth * p.jawOpen);
  addMouthSpread(rig, w.wide, -CORNER_PULL_IN * mouth * p.jawOpen, 0, out);
  addMouthSpread(rig, w.wide, WIDE_PUSH * mouth * p.mouthWide, 0, out);
  addMouthSpread(rig, w.smile, SMILE_PUSH * mouth * p.smile, SMILE_LIFT * mouth * p.smile, out);
  addRound(rig, p.mouthRound, out);
  addVertical(out, w.lidUpperR, lidTravel(rig, RIGHT_EYE) * p.lidCloseR);
  addVertical(out, w.lidUpperL, lidTravel(rig, LEFT_EYE) * p.lidCloseL);
  addVertical(out, w.brow, -BROW_LIFT * rig.faceScale * p.brow);
  pressLips(rig, p.lipPress, out);
  applyHead(rig, p, out);
  return out;
}
