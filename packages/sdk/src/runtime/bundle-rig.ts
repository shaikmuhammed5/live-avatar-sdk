import type { AvatarBundle } from "../core/bundle.js";
import { headRegion } from "../face/head-region.js";
import { buildRig, type Rig } from "../face/rig.js";

const FOREGROUND = 127;
/** An image counts as cut out when at least this share of its pixels is transparent. */
const MIN_CLEAR_SHARE = 0.01;

/** RGBA of the image drawn at size x size, or null when it cannot be read (no OffscreenCanvas, no 2D context, a tainted image). */
function readPixels(image: ImageBitmap, size: number): Uint8ClampedArray | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const canvas = new OffscreenCanvas(size, size);
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
  } catch {
    // A cross-origin bitmap throws SecurityError here; the head region then uses the ellipse fallback.
    return null;
  } finally {
    [canvas.width, canvas.height] = [0, 0];
  }
}

/** Alpha channel (0..255) of the image drawn at size x size, or null when it is (nearly) opaque everywhere or cannot be read. */
export function imageAlpha(image: ImageBitmap, size: number): Uint8Array | null {
  const data = readPixels(image, size);
  if (!data) return null;
  const alpha = new Uint8Array(size * size);
  let clear = 0;
  for (let k = 0; k < alpha.length; k += 1) {
    alpha[k] = data[k * 4 + 3] ?? 0;
    clear += (alpha[k] ?? 0) <= FOREGROUND ? 1 : 0;
  }
  return clear >= MIN_CLEAR_SHARE * alpha.length ? alpha : null;
}

/** The bundle's rig, with the head region read from the image at load: its hair contour when cut out, else the ellipse fallback. */
export function rigForBundle(bundle: AvatarBundle): Rig {
  const size = bundle.manifest.size;
  const landmarksPx = Float32Array.from(bundle.landmarks, (v) => v * size);
  return buildRig(bundle.landmarks, size, headRegion(imageAlpha(bundle.image, size), size, landmarksPx));
}
