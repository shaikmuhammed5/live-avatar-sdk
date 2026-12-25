import type { Pixels } from "../create/pixels";
import { FACE_OVAL } from "../face/indices";
import { createPrng } from "../motion/prng";
import { fixtureLandmarks } from "./fixture";

export type Rgb = readonly [number, number, number];
export type Backdrop = (x: number, y: number) => Rgb;

export interface PortraitOptions {
  readonly backdrop: Backdrop;
  readonly noise?: number;
  readonly seed?: number;
}

const SKIN: Rgb = [217, 167, 130];

type Point = readonly [number, number];

function insidePolygon(poly: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i] ?? [0, 0];
    const [xj, yj] = poly[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function paintPortrait(size: number, opts: PortraitOptions): Pixels {
  const lm = fixtureLandmarks();
  const oval = FACE_OVAL.map((id): Point => [(lm[id * 2] ?? 0) * size, (lm[id * 2 + 1] ?? 0) * size]);
  const rng = createPrng(opts.seed ?? 1);
  const amp = opts.noise ?? 0;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const rgb = insidePolygon(oval, x + 0.5, y + 0.5) ? SKIN : opts.backdrop(x, y);
      const i = (y * size + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) data[i + ch] = (rgb[ch] ?? 0) + (amp > 0 ? Math.round((rng() * 2 - 1) * amp) : 0);
      data[i + 3] = 255;
    }
  }
  return { data, width: size, height: size };
}

export function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
