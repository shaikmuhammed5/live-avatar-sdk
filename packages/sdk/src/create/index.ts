import type { AvatarBundle, AvatarManifest } from "../core/bundle.js";
import { AvatarError, toAvatarError } from "../core/errors.js";
import { detectTeethVisible, sampleColors } from "./colors.js";
import { CROP_SIZE, computeCrop, remapLandmarks, type Crop } from "./crop.js";
import { detectFaces, type MediaPipeOptions } from "./detect.js";
import { buildManifest, encodeImage, type EncodedImage } from "./export.js";
import { decodeInput } from "./input.js";
import { refineMouthSeam } from "./mouth-seam.js";
import { pixelsToBitmap, type Pixels } from "./pixels.js";
import { checkQuality, type QualityIssue } from "./quality.js";
import { runPixelJob } from "./run-pixels.js";

export { exportSingleFile, exportZip } from "./export.js";
export { checkQuality } from "./quality.js";
export { decodeInput } from "./input.js";
export type { QualityCode, QualityIssue } from "./quality.js";
export type { MediaPipeOptions } from "./detect.js";

export type CreateStep = "decode" | "detect" | "check" | "crop" | "background" | "encode";

export interface CreateOptions {
  /** Default true. With a kept (or unremovable) opaque backdrop only an ellipse around the face moves with the head; the backdrop and hair outside it stay still. */
  readonly removeBackground?: boolean;
  readonly name?: string;
  readonly mediapipe?: MediaPipeOptions;
  readonly onProgress?: (step: CreateStep) => void;
}

/** On success, `preview` and `bundle.image` are separate bitmaps: closing `preview` does not affect a bundle in use. */
export type CreateResult =
  | {
      readonly ok: true;
      readonly bundle: AvatarBundle;
      readonly manifest: AvatarManifest;
      readonly image: EncodedImage;
      readonly preview: ImageBitmap;
      readonly tight: boolean;
      readonly backgroundRemoved: boolean;
    }
  | { readonly ok: false; readonly reasons: readonly QualityIssue[] };

const DEFAULT_NAME = "Avatar";

interface Cropped {
  readonly px: Pixels;
  readonly lm640: Float32Array;
  readonly crop: Crop;
}

function renderCrop(img: ImageBitmap, face: Float32Array): Cropped {
  const crop = computeCrop(face, img.width, img.height);
  const ctx = new OffscreenCanvas(CROP_SIZE, CROP_SIZE).getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new AvatarError("CREATE_FAILED", "2d canvas is not available");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(crop.scale, 0, 0, crop.scale, crop.tx, crop.ty);
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, CROP_SIZE, CROP_SIZE);
  const px = Object.freeze({ data, width: CROP_SIZE, height: CROP_SIZE });
  return { px, lm640: remapLandmarks(face, img.width, img.height, crop), crop };
}

/** Snaps the mouth seam onto a drawn mouth line (a no-op on photos); landmarks the refinement left alone keep their exact values. */
function refineSeam(cropped: Cropped): Cropped {
  const px = Float32Array.from(cropped.lm640, (v) => v * CROP_SIZE);
  const refined = refineMouthSeam(cropped.px, px);
  return { ...cropped, lm640: cropped.lm640.map((v, k) => (refined[k] === px[k] ? v : (refined[k] ?? 0) / CROP_SIZE)) };
}

async function cutBackground(cropped: Cropped, opts: CreateOptions, progress: (s: CreateStep) => void) {
  if (!(opts.removeBackground ?? true)) return { px: cropped.px, backgroundRemoved: false };
  progress("background");
  const bg = await runPixelJob({ kind: "background", px: cropped.px, lm640: cropped.lm640 });
  return { px: bg.pixels, backgroundRemoved: bg.applied };
}

async function encodePixels(px: Pixels): Promise<EncodedImage> {
  const canvas = new OffscreenCanvas(px.width, px.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new AvatarError("CREATE_FAILED", "2d canvas is not available");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return encodeImage(canvas);
}

async function finish(cropped: Cropped, opts: CreateOptions, progress: (s: CreateStep) => void): Promise<CreateResult> {
  const { px, backgroundRemoved } = await cutBackground(cropped, opts, progress);
  progress("encode");
  const image = await encodePixels(px);
  const manifest = buildManifest({
    name: opts.name ?? DEFAULT_NAME,
    style: "photo",
    lm640: cropped.lm640,
    colors: sampleColors(px, cropped.lm640),
    teethVisible: detectTeethVisible(cropped.px, cropped.lm640),
    image: `avatar.${image.ext}`,
  });
  const [player, preview] = await Promise.all([pixelsToBitmap(px), pixelsToBitmap(px)]);
  const bundle: AvatarBundle = Object.freeze({ manifest, landmarks: cropped.lm640, image: player });
  return Object.freeze({ ok: true, bundle, manifest, image, preview, tight: cropped.crop.tight, backgroundRemoved });
}

/** Failures are AvatarErrors: INVALID_INPUT and DETECTION_FAILED from their steps, CREATE_FAILED for anything else. */
export async function createAvatarFromPhoto(file: Blob, opts: CreateOptions = {}): Promise<CreateResult> {
  try {
    return await runPipeline(file, opts);
  } catch (cause) {
    throw toAvatarError(cause, "CREATE_FAILED", "avatar creation failed");
  }
}

async function runPipeline(file: Blob, opts: CreateOptions): Promise<CreateResult> {
  const progress = opts.onProgress ?? (() => undefined);
  progress("decode");
  const img = await decodeInput(file);
  try {
    progress("detect");
    const faces = await detectFaces(img, opts.mediapipe);
    progress("check");
    const reasons = checkQuality(faces, img.width, img.height);
    const [face] = faces;
    if (reasons.length > 0 || !face) return Object.freeze({ ok: false, reasons });
    progress("crop");
    return await finish(refineSeam(renderCrop(img, face)), opts, progress);
  } finally {
    img.close();
  }
}
