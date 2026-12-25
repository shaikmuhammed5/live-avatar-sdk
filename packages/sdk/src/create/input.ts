import { AvatarError } from "../core/errors.js";

export const MAX_INPUT_BYTES = 15 * 1024 * 1024;
export const MAX_DETECT_SIDE = 2048;

const ACCEPTED_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

function assertAcceptable(file: Blob): void {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new AvatarError("INVALID_INPUT", "Use a JPEG, PNG or WebP photo.");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new AvatarError("INVALID_INPUT", "Photo is larger than 15 MB. Use a smaller file.");
  }
}

async function decode(file: Blob, resize?: { width: number; height: number }): Promise<ImageBitmap> {
  const base: ImageBitmapOptions = { imageOrientation: "from-image" };
  return createImageBitmap(file, resize ? { ...base, resizeWidth: resize.width, resizeHeight: resize.height, resizeQuality: "high" } : base);
}

function fitWithin(width: number, height: number): { width: number; height: number } {
  const scale = MAX_DETECT_SIDE / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function decodeInput(file: Blob): Promise<ImageBitmap> {
  assertAcceptable(file);
  try {
    const bitmap = await decode(file);
    if (Math.max(bitmap.width, bitmap.height) <= MAX_DETECT_SIDE) return bitmap;
    const target = fitWithin(bitmap.width, bitmap.height);
    bitmap.close();
    return await decode(file, target);
  } catch (cause) {
    throw new AvatarError("INVALID_INPUT", "Could not read this photo. Try another file.", { cause });
  }
}
