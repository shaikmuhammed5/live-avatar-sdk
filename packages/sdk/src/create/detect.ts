import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { AvatarError } from "../core/errors.js";
import { LANDMARK_FLOATS } from "../core/landmarks-codec.js";

export interface MediaPipeOptions {
  readonly wasmBase?: string;
  readonly modelUrl?: string;
}

export const TASKS_VISION_VERSION = "1.3.0";
const DEFAULT_WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`;
const DEFAULT_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const MAX_FACES = 2;

const landmarkers = new Map<string, Promise<FaceLandmarker>>();

async function loadLandmarker(wasmBase: string, modelUrl: string): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(wasmBase);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelUrl },
    runningMode: "IMAGE",
    numFaces: MAX_FACES,
    outputFaceBlendshapes: false,
  });
}

function cachedLandmarker(wasmBase: string, modelUrl: string): Promise<FaceLandmarker> {
  const key = `${wasmBase}|${modelUrl}`;
  const hit = landmarkers.get(key);
  if (hit) return hit;
  const pending = loadLandmarker(wasmBase, modelUrl).catch((cause: unknown) => {
    landmarkers.delete(key);
    throw cause;
  });
  landmarkers.set(key, pending);
  return pending;
}

function flatten(face: readonly { readonly x: number; readonly y: number }[]): Float32Array {
  const out = new Float32Array(LANDMARK_FLOATS);
  face.forEach((point, i) => {
    out[i * 2] = point.x;
    out[i * 2 + 1] = point.y;
  });
  return out;
}

export async function detectFaces(img: ImageBitmap, mp: MediaPipeOptions = {}): Promise<readonly Float32Array[]> {
  try {
    const landmarker = await cachedLandmarker(mp.wasmBase ?? DEFAULT_WASM_BASE, mp.modelUrl ?? DEFAULT_MODEL_URL);
    return landmarker.detect(img).faceLandmarks.map(flatten);
  } catch (cause) {
    throw new AvatarError("DETECTION_FAILED", "Face detection failed. Check your connection and try again.", { cause });
  }
}
