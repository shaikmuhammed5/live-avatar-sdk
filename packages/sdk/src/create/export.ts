import { strToU8, zipSync } from "fflate";
import { parseManifest, type AvatarManifest, type AvatarStyle } from "../core/bundle.js";
import { encodeLandmarks } from "../core/landmarks-codec.js";
import { CROP_SIZE } from "./crop.js";

const WEBP_QUALITY = 0.92;
const CREATED_WITH = "live-avatar-sdk";
const BASE64_CHUNK = 0x8000;

export interface ManifestInput {
  readonly name: string;
  readonly style: AvatarStyle;
  readonly lm640: Float32Array;
  readonly colors: { readonly lip: string; readonly eye: string };
  readonly teethVisible: boolean;
  readonly image: string;
}

export interface EncodedImage {
  readonly blob: Blob;
  readonly ext: "webp" | "png";
}

export function buildManifest(input: ManifestInput): AvatarManifest {
  return parseManifest({
    format: "live-avatar",
    version: 1,
    name: input.name,
    image: input.image,
    size: CROP_SIZE,
    style: input.style,
    landmarks: encodeLandmarks(input.lm640),
    colors: { lip: input.colors.lip, eye: input.colors.eye },
    teethVisible: input.teethVisible,
    createdWith: CREATED_WITH,
  });
}

export async function encodeImage(canvas: OffscreenCanvas): Promise<EncodedImage> {
  const webp = await canvas.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY });
  if (webp.type === "image/webp") return Object.freeze({ blob: webp, ext: "webp" });
  const png = await canvas.convertToBlob({ type: "image/png" });
  return Object.freeze({ blob: png, ext: "png" });
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportZip(manifest: AvatarManifest, image: { blob: Blob; ext: string }): Promise<Blob> {
  const imageName = `avatar.${image.ext}`;
  const json = JSON.stringify({ ...manifest, image: imageName }, null, 2);
  const zipped = zipSync({
    "avatar.json": strToU8(json),
    [imageName]: [await blobBytes(image.blob), { level: 0 }],
  });
  return new Blob([zipped], { type: "application/zip" });
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
}

export async function exportSingleFile(manifest: AvatarManifest, image: { blob: Blob }): Promise<AvatarManifest> {
  const dataUrl = `data:${image.blob.type};base64,${toBase64(await blobBytes(image.blob))}`;
  return parseManifest({ ...manifest, image: dataUrl });
}
