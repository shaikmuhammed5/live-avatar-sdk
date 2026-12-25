import { avatarManifestUrl, getAvatarInfo, isAvatarId } from "../catalog/index.js";
import { AvatarError } from "./errors.js";
import { decodeLandmarks } from "./landmarks-codec.js";

export type AvatarStyle = "photo";

export interface AvatarManifest {
  readonly format: "live-avatar";
  readonly version: 1;
  readonly name: string;
  readonly image: string;
  readonly size: number;
  readonly style: AvatarStyle;
  readonly landmarks: string;
  readonly colors: { readonly lip: string; readonly eye: string };
  readonly teethVisible: boolean;
  readonly createdWith?: string;
}

export interface AvatarBundle {
  readonly manifest: AvatarManifest;
  readonly landmarks: Float32Array;
  readonly image: ImageBitmap;
}

export interface LoadAvatarOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  /** Where built-in avatar ids such as "real-as-f-4" load from; defaults to the CDN, and a relative value resolves against `baseUrl`. */
  readonly avatarBase?: string;
}

const FORMAT_ID = "live-avatar";
const SUPPORTED_VERSION = 1;
const MAX_SIZE = 2048;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function invalid(message: string): AvatarError {
  return new AvatarError("INVALID_MANIFEST", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.length === 0) {
    throw invalid(`manifest.${key} must be a non-empty string`);
  }
  return value;
}

function requireColor(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || !HEX_COLOR.test(value)) {
    throw invalid(`manifest.colors.${key} must be a #rrggbb hex color`);
  }
  return value;
}

export function parseManifest(json: unknown): AvatarManifest {
  if (!isRecord(json)) throw invalid("manifest must be a JSON object");
  if (json.format !== FORMAT_ID) throw invalid(`manifest.format must be "${FORMAT_ID}"`);
  if (typeof json.version !== "number" || !Number.isFinite(json.version)) throw invalid("manifest.version must be a number");
  if (json.version !== SUPPORTED_VERSION) {
    throw new AvatarError("UNSUPPORTED_VERSION", `unsupported manifest version: ${String(json.version)}`);
  }
  const { size, style, colors, teethVisible, createdWith } = json;
  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0 || size > MAX_SIZE) {
    throw invalid(`manifest.size must be a positive integer up to ${MAX_SIZE}`);
  }
  if (style !== "photo") throw invalid('manifest.style must be "photo"');
  if (!isRecord(colors)) throw invalid("manifest.colors must be an object");
  if (typeof teethVisible !== "boolean") throw invalid("manifest.teethVisible must be a boolean");
  if (createdWith !== undefined && typeof createdWith !== "string") {
    throw invalid("manifest.createdWith must be a string");
  }
  const landmarks = requireString(json, "landmarks");
  decodeLandmarks(landmarks);
  return Object.freeze({
    format: FORMAT_ID,
    version: SUPPORTED_VERSION,
    name: requireString(json, "name"),
    image: requireString(json, "image"),
    size,
    style,
    landmarks,
    colors: Object.freeze({ lip: requireColor(colors, "lip"), eye: requireColor(colors, "eye") }),
    teethVisible,
    ...(createdWith === undefined ? {} : { createdWith }),
  });
}

function defaultBase(): string | undefined {
  return typeof location === "undefined" ? undefined : location.href;
}

function resolveUrl(ref: string, base: string | undefined, code: "INVALID_MANIFEST" | "IMAGE_LOAD_FAILED"): string {
  try {
    return new URL(ref, base).href;
  } catch (cause) {
    throw new AvatarError(code, `cannot resolve "${ref}"`, { cause });
  }
}

async function fetchOk(
  doFetch: typeof fetch,
  url: string,
  code: "INVALID_MANIFEST" | "IMAGE_LOAD_FAILED",
): Promise<Response> {
  let response: Response;
  try {
    response = await doFetch(url);
  } catch (cause) {
    throw new AvatarError(code, `request failed: ${url}`, { cause });
  }
  if (!response.ok) throw new AvatarError(code, `request failed (${response.status}): ${url}`);
  return response;
}

/** A built-in id becomes its manifest URL under `avatarBase`; any other string is returned unchanged. */
function manifestRef(src: string, avatarBase: string | undefined): string {
  if (!isAvatarId(src)) return src;
  if (!getAvatarInfo(src)) throw new AvatarError("INVALID_INPUT", `unknown avatar id "${src}"`);
  return avatarManifestUrl(src, avatarBase);
}

async function fetchManifest(url: string, doFetch: typeof fetch): Promise<unknown> {
  const response = await fetchOk(doFetch, url, "INVALID_MANIFEST");
  try {
    return await response.json();
  } catch (cause) {
    throw new AvatarError("INVALID_MANIFEST", `manifest is not valid JSON: ${url}`, { cause });
  }
}

async function fetchImage(url: string, doFetch: typeof fetch): Promise<ImageBitmap> {
  const response = await fetchOk(doFetch, url, "IMAGE_LOAD_FAILED");
  try {
    return await createImageBitmap(await response.blob(), { premultiplyAlpha: "none" });
  } catch (cause) {
    throw new AvatarError("IMAGE_LOAD_FAILED", `image could not be decoded: ${url}`, { cause });
  }
}

/** Loads a bundle from a built-in avatar id, a manifest URL, or a manifest object. */
export async function loadAvatar(
  src: string | AvatarManifest,
  opts: LoadAvatarOptions = {},
): Promise<AvatarBundle> {
  const doFetch = opts.fetch ?? ((input, init) => fetch(input, init));
  let manifest: AvatarManifest;
  let imageBase: string | undefined;
  if (typeof src === "string") {
    const manifestUrl = resolveUrl(manifestRef(src, opts.avatarBase), opts.baseUrl ?? defaultBase(), "INVALID_MANIFEST");
    manifest = parseManifest(await fetchManifest(manifestUrl, doFetch));
    imageBase = manifestUrl;
  } else {
    manifest = parseManifest(src);
    imageBase = opts.baseUrl ?? defaultBase();
  }
  const imageUrl = resolveUrl(manifest.image, imageBase, "IMAGE_LOAD_FAILED");
  const image = await fetchImage(imageUrl, doFetch);
  if (image.width !== manifest.size || image.height !== manifest.size) {
    image.close();
    throw invalid(`image is ${image.width}x${image.height}, manifest.size is ${manifest.size}`);
  }
  return Object.freeze({ manifest, landmarks: decodeLandmarks(manifest.landmarks), image });
}
