import { LEFT_EYE, LIP_COLOR_PAIRS, LIPS_INNER_LOWER, LIPS_INNER_UPPER, MOUTH_CORNERS, RIGHT_EYE, type EyeIndices } from "../face/indices.js";
import type { Pixels } from "./pixels.js";

const EYE_SAMPLES = 6;
const EYE_MAX_SATURATION = 0.25;
const EYE_FALLBACK = "#f2f2f2";
const TEETH_MIN_GAP = 0.03;
const TEETH_MIN_LUMINANCE = 0.6;
const TEETH_MAX_SATURATION = 0.3;
const MID_UPPER = 13;
const MID_LOWER = 14;
const [MOUTH_RIGHT = 61, MOUTH_LEFT = 291] = MOUTH_CORNERS;
const INNER_LOOP: readonly number[] = [...LIPS_INNER_UPPER, ...[...LIPS_INNER_LOWER].reverse()];

type Point = readonly [number, number];
type Rgb = readonly [number, number, number];

const pointPx = (lm: Float32Array, id: number, px: Pixels): Point => [
  (lm[id * 2] ?? 0) * px.width,
  (lm[id * 2 + 1] ?? 0) * px.height,
];
const mid = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function rgbAt(px: Pixels, x: number, y: number): Rgb {
  const cx = Math.min(px.width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(px.height - 1, Math.max(0, Math.round(y)));
  const i = (cy * px.width + cx) * 4;
  return [px.data[i] ?? 0, px.data[i + 1] ?? 0, px.data[i + 2] ?? 0];
}

function toHex(c: Rgb): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const m = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[m] ?? 0) : ((sorted[m - 1] ?? 0) + (sorted[m] ?? 0)) / 2;
}

function saturation([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const delta = max - min;
  if (delta === 0) return 0;
  return delta / (1 - Math.abs(max + min - 1));
}

const luminance = ([r, g, b]: Rgb): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function lipColor(px: Pixels, lm: Float32Array): Rgb {
  const samples = LIP_COLOR_PAIRS.map(([a, b]) => {
    const [x, y] = mid(pointPx(lm, a, px), pointPx(lm, b, px));
    return rgbAt(px, x, y);
  });
  const channel = (ch: 0 | 1 | 2): number => median(samples.map((s) => s[ch]));
  return [channel(0), channel(1), channel(2)];
}

function eyeSamples(px: Pixels, lm: Float32Array, eye: EyeIndices): readonly Rgb[] {
  const outer = pointPx(lm, eye.outer, px);
  const inner = pointPx(lm, eye.inner, px);
  return Array.from({ length: EYE_SAMPLES }, (_, k) => {
    const t = (k + 0.5) / EYE_SAMPLES;
    return rgbAt(px, outer[0] + (inner[0] - outer[0]) * t, outer[1] + (inner[1] - outer[1]) * t);
  });
}

function eyeColor(px: Pixels, lm: Float32Array): string {
  const candidates = [...eyeSamples(px, lm, RIGHT_EYE), ...eyeSamples(px, lm, LEFT_EYE)].filter(
    (c) => saturation(c) < EYE_MAX_SATURATION,
  );
  const brightest = candidates.reduce<Rgb | undefined>(
    (best, c) => (best === undefined || luminance(c) > luminance(best) ? c : best),
    undefined,
  );
  return brightest === undefined ? EYE_FALLBACK : toHex(brightest);
}

export function sampleColors(px: Pixels, lm640: Float32Array): { readonly lip: string; readonly eye: string } {
  return Object.freeze({ lip: toHex(lipColor(px, lm640)), eye: eyeColor(px, lm640) });
}

function insidePolygon(poly: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i] ?? [0, 0];
    const [xj, yj] = poly[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function meanInside(px: Pixels, poly: readonly Point[]): Rgb | undefined {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(px.width - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(px.height - 1, Math.ceil(Math.max(...ys)));
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (!insidePolygon(poly, x + 0.5, y + 0.5)) continue;
      const [r, g, b] = rgbAt(px, x, y);
      sum[0] = (sum[0] ?? 0) + r;
      sum[1] = (sum[1] ?? 0) + g;
      sum[2] = (sum[2] ?? 0) + b;
      count += 1;
    }
  }
  return count === 0 ? undefined : [(sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count];
}

export function detectTeethVisible(px: Pixels, lm640: Float32Array): boolean {
  const gap = dist(pointPx(lm640, MID_UPPER, px), pointPx(lm640, MID_LOWER, px));
  const mouthWidth = dist(pointPx(lm640, MOUTH_RIGHT, px), pointPx(lm640, MOUTH_LEFT, px));
  if (gap < TEETH_MIN_GAP * mouthWidth) return false;
  const mean = meanInside(px, INNER_LOOP.map((id) => pointPx(lm640, id, px)));
  return mean !== undefined && luminance(mean) > TEETH_MIN_LUMINANCE && saturation(mean) < TEETH_MAX_SATURATION;
}
