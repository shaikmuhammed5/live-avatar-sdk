import { FACE_OVAL } from "../face/indices.js";

export type QualityCode = "noFace" | "multipleFaces" | "tooSmall" | "turned" | "tilted" | "mouthOpen" | "cutOff";

export interface QualityIssue {
  readonly code: QualityCode;
  readonly message: string;
}

const RIGHT_IRIS = 468;
const LEFT_IRIS = 473;
const MIN_EYE_DISTANCE_PX = 36;
const MIN_TURN_RATIO = 0.58;
const MAX_TILT_DEG = 14;
const MAX_MOUTH_OPEN_RATIO = 0.16;

const MESSAGES: Readonly<Record<QualityCode, string>> = {
  noFace: "No face found. Use a clear photo of one face.",
  multipleFaces: "More than one face found. Use a photo with a single person.",
  tooSmall: "Face is too small. Move closer or crop the photo.",
  turned: "Face the camera directly.",
  tilted: "Keep your head level.",
  mouthOpen: "Close your mouth.",
  cutOff: "Keep the whole face inside the photo.",
};

const issue = (code: QualityCode): QualityIssue => Object.freeze({ code, message: MESSAGES[code] });

function dist(face: Float32Array, a: number, b: number, width: number, height: number): number {
  return Math.hypot(((face[a * 2] ?? 0) - (face[b * 2] ?? 0)) * width, ((face[a * 2 + 1] ?? 0) - (face[b * 2 + 1] ?? 0)) * height);
}

function isTurned(face: Float32Array, w: number, h: number): boolean {
  const right = dist(face, 33, 234, w, h);
  const left = dist(face, 263, 454, w, h);
  const widest = Math.max(right, left);
  return widest > 0 && Math.min(right, left) / widest < MIN_TURN_RATIO;
}

function isTilted(face: Float32Array, w: number, h: number): boolean {
  const dx = ((face[LEFT_IRIS * 2] ?? 0) - (face[RIGHT_IRIS * 2] ?? 0)) * w;
  const dy = ((face[LEFT_IRIS * 2 + 1] ?? 0) - (face[RIGHT_IRIS * 2 + 1] ?? 0)) * h;
  return Math.abs((Math.atan2(dy, dx) * 180) / Math.PI) > MAX_TILT_DEG;
}

function isMouthOpen(face: Float32Array, w: number, h: number): boolean {
  const width = dist(face, 61, 291, w, h);
  return width > 0 && dist(face, 13, 14, w, h) / width > MAX_MOUTH_OPEN_RATIO;
}

function isCutOff(face: Float32Array): boolean {
  return FACE_OVAL.some((id) => {
    const x = face[id * 2] ?? 0;
    const y = face[id * 2 + 1] ?? 0;
    return x < 0 || x > 1 || y < 0 || y > 1;
  });
}

export function checkQuality(faces: readonly Float32Array[], width: number, height: number): readonly QualityIssue[] {
  const [face] = faces;
  if (!face) return Object.freeze([issue("noFace")]);
  if (faces.length > 1) return Object.freeze([issue("multipleFaces")]);
  const found: QualityIssue[] = [];
  if (dist(face, RIGHT_IRIS, LEFT_IRIS, width, height) < MIN_EYE_DISTANCE_PX) found.push(issue("tooSmall"));
  if (isTurned(face, width, height)) found.push(issue("turned"));
  if (isTilted(face, width, height)) found.push(issue("tilted"));
  if (isMouthOpen(face, width, height)) found.push(issue("mouthOpen"));
  if (isCutOff(face)) found.push(issue("cutOff"));
  return Object.freeze(found);
}
