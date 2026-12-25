import type { AvatarBundle } from "../core/bundle.js";
import type { Rig } from "../face/rig.js";
import type { EyeOverlay } from "./eyes.js";

export type { EyeOverlay } from "./eyes.js";

export type Rgb = readonly [number, number, number];

/** Soft elliptical layer in rig px: colour runs from `inner` at the centre to `outer` at radius `core`, then alpha feathers to 0 at radius 1. */
export interface SoftShape {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly angle: number;
  readonly inner: Rgb;
  readonly outer: Rgb;
  readonly core: number;
  readonly alpha: number;
}

/** Soft stroke along the inner-lip loop (both sides of the cut edge); `width` is in rig px. */
export interface MouthRim {
  readonly rgb: Rgb;
  readonly alpha: number;
  readonly width: number;
}

/** Layers are drawn inside `loop` in this order: cavity fill, tongue, lower teeth, upper teeth, lip shadow; then the rim. */
export interface MouthInterior {
  readonly visible: boolean;
  readonly loop: Float32Array;
  readonly cavity: Rgb;
  readonly tongue: SoftShape;
  readonly lowerTeeth: SoftShape | null;
  readonly upperTeeth: SoftShape | null;
  readonly lipShadow: SoftShape;
  readonly rim: MouthRim;
}

export interface Frame {
  readonly vertices: Float32Array;
  readonly mouth: MouthInterior;
  readonly eyes: readonly [EyeOverlay, EyeOverlay];
  readonly opacity: number;
  /** Head pose from `headAffine` (rest px to deformed px); lets Canvas 2D move the face as one layer. Absent means unknown. */
  readonly head?: Float64Array;
}

/** Draw order: face mesh, then eye overlays, then mouth interior (which must cover the rest-texture lip-gap band whenever visible). */
export interface Renderer {
  readonly kind: "webgl" | "canvas2d";
  init(canvas: HTMLCanvasElement, bundle: AvatarBundle, rig: Rig): void;
  draw(frame: Frame): void;
  resize(px: number): void;
  destroy(): void;
  onLost(cb: () => void): void;
  /** Called after a lost context was restored and the renderer rebuilt its resources. */
  onRestored(cb: () => void): void;
}
