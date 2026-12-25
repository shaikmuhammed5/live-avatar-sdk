import { parseManifest, type AvatarBundle } from "../core/bundle.js";
import { AvatarError } from "../core/errors.js";
import { LANDMARK_FLOATS } from "../core/landmarks-codec.js";
import type { RendererPreference } from "./select.js";

const PREFERENCES: readonly RendererPreference[] = ["auto", "webgl", "canvas2d"];

interface CheckedOptions {
  readonly container?: unknown;
  readonly size?: number;
  readonly renderer?: RendererPreference;
}

export function validateOptions(opts: CheckedOptions): void {
  if (typeof HTMLElement === "undefined" || !(opts?.container instanceof HTMLElement)) {
    throw new AvatarError("INVALID_INPUT", "options.container must be an HTMLElement");
  }
  if (opts.size !== undefined && !(Number.isFinite(opts.size) && opts.size > 0)) {
    throw new AvatarError("INVALID_INPUT", "options.size must be a positive number");
  }
  if (opts.renderer !== undefined && !PREFERENCES.includes(opts.renderer)) {
    throw new AvatarError("INVALID_INPUT", `unknown renderer: ${String(opts.renderer)}`);
  }
}

/** Validates a bundle that may have been built by hand: manifest, 956 landmark floats, and a matching ImageBitmap. */
export function checkBundle(bundle: AvatarBundle): AvatarBundle {
  const manifest = parseManifest(bundle.manifest);
  const { landmarks, image } = bundle;
  if (!(landmarks instanceof Float32Array) || landmarks.length !== LANDMARK_FLOATS) {
    throw new AvatarError("INVALID_MANIFEST", `bundle.landmarks must be a Float32Array of ${LANDMARK_FLOATS} values`);
  }
  if (typeof ImageBitmap === "undefined" || !(image instanceof ImageBitmap)) {
    throw new AvatarError("INVALID_INPUT", "bundle.image must be an ImageBitmap");
  }
  if (image.width !== manifest.size || image.height !== manifest.size) {
    throw new AvatarError("INVALID_MANIFEST", `bundle.image is ${image.width}x${image.height}, manifest.size is ${manifest.size}`);
  }
  return bundle;
}
