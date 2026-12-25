import { AvatarError } from "./errors.js";

export const LANDMARK_COUNT = 478;
export const LANDMARK_FLOATS = LANDMARK_COUNT * 2;

const RANGE_MIN = -0.25;
const RANGE_MAX = 1.25;
const RANGE_SPAN = RANGE_MAX - RANGE_MIN;
const UINT16_MAX = 65535;
const BYTES_PER_VALUE = 2;

export function encodeLandmarks(points: Float32Array): string {
  const view = new DataView(new ArrayBuffer(points.length * BYTES_PER_VALUE));
  for (let i = 0; i < points.length; i += 1) {
    const clamped = Math.min(RANGE_MAX, Math.max(RANGE_MIN, points[i] ?? 0));
    const quantised = Math.round(((clamped - RANGE_MIN) / RANGE_SPAN) * UINT16_MAX);
    view.setUint16(i * BYTES_PER_VALUE, quantised, true);
  }
  return btoa(bytesToBinary(new Uint8Array(view.buffer)));
}

export function decodeLandmarks(b64: string): Float32Array {
  const bytes = base64ToBytes(b64);
  if (bytes.length !== LANDMARK_FLOATS * BYTES_PER_VALUE) {
    throw new AvatarError(
      "INVALID_MANIFEST",
      `landmarks must hold ${LANDMARK_FLOATS} values, got ${bytes.length / BYTES_PER_VALUE}`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(LANDMARK_FLOATS);
  for (let i = 0; i < LANDMARK_FLOATS; i += 1) {
    out[i] = (view.getUint16(i * BYTES_PER_VALUE, true) / UINT16_MAX) * RANGE_SPAN + RANGE_MIN;
  }
  return out;
}

function bytesToBinary(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return binary;
}

function base64ToBytes(b64: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(b64);
  } catch (cause) {
    throw new AvatarError("INVALID_MANIFEST", "landmarks are not valid base64", { cause });
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
