import { FACE_OVAL } from "../face/indices.js";
import type { Pixels } from "./pixels.js";

export interface BackgroundResult {
  readonly pixels: Pixels;
  readonly applied: boolean;
  readonly residual: number;
}

const OPAQUE_MIN = 250;
const EDGE_BAND = 0.04;
const SIDE_BAND_HEIGHT = 0.55;
const MAX_RESIDUAL = 9;
const FILL_DISTANCE = 20;
const OVAL_DILATION = 0.5;
const NECK_WIDTH = 0.6;

type Plane = readonly [Float64Array, Float64Array, Float64Array];
type Point = readonly [number, number];

function isSample(x: number, y: number, w: number, h: number): boolean {
  const band = Math.ceil(EDGE_BAND * w);
  if (y < Math.ceil(EDGE_BAND * h)) return true;
  return y < SIDE_BAND_HEIGHT * h && (x < band || x >= w - band);
}

function solve3(m: readonly number[], rhs: readonly number[]): Float64Array {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const [r0 = 0, r1 = 0, r2 = 0] = rhs;
  if (Math.abs(det) < 1e-12) return new Float64Array([r0 / (a || 1), 0, 0]);
  return new Float64Array([
    (r0 * (e * i - f * h) - b * (r1 * i - f * r2) + c * (r1 * h - e * r2)) / det,
    (a * (r1 * i - f * r2) - r0 * (d * i - f * g) + c * (d * r2 - r1 * g)) / det,
    (a * (e * r2 - r1 * h) - b * (d * r2 - r1 * g) + r0 * (d * h - e * g)) / det,
  ]);
}

function fitPlane(px: Pixels): { readonly plane: Plane; readonly count: number } {
  const { data, width: w, height: h } = px;
  const s = new Float64Array(6);
  const rhs: Plane = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (!isSample(x, y, w, h) || (data[i + 3] ?? 0) <= OPAQUE_MIN) continue;
      const u = x / w;
      const v = y / h;
      const terms = [1, u, v, u * u, u * v, v * v];
      terms.forEach((t, k) => (s[k] = (s[k] ?? 0) + t));
      rhs.forEach((r, ch) => {
        const c = data[i + ch] ?? 0;
        r[0] = (r[0] ?? 0) + c;
        r[1] = (r[1] ?? 0) + c * u;
        r[2] = (r[2] ?? 0) + c * v;
      });
    }
  }
  const [n = 0, su = 0, sv = 0, suu = 0, suv = 0, svv = 0] = s;
  const m = [n, su, sv, su, suu, suv, sv, suv, svv];
  const plane: Plane = [solve3(m, [...rhs[0]]), solve3(m, [...rhs[1]]), solve3(m, [...rhs[2]])];
  return { plane, count: n };
}

function planeDistance(px: Pixels, plane: Plane, x: number, y: number): number {
  const i = (y * px.width + x) * 4;
  const u = x / px.width;
  const v = y / px.height;
  let sum = 0;
  for (let ch = 0; ch < 3; ch += 1) {
    const p = plane[ch as 0 | 1 | 2];
    const diff = (px.data[i + ch] ?? 0) - ((p[0] ?? 0) + (p[1] ?? 0) * u + (p[2] ?? 0) * v);
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

function meanResidual(px: Pixels, plane: Plane, count: number): number {
  if (count === 0) return Infinity;
  let total = 0;
  for (let y = 0; y < px.height; y += 1) {
    for (let x = 0; x < px.width; x += 1) {
      if (!isSample(x, y, px.width, px.height) || (px.data[(y * px.width + x) * 4 + 3] ?? 0) <= OPAQUE_MIN) continue;
      total += planeDistance(px, plane, x, y);
    }
  }
  return total / count;
}

type Span = readonly [number, number];

function interiorSpans(poly: readonly Point[], y: number): Span[] {
  const xs: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i] ?? [0, 0];
    const [xj, yj] = poly[j] ?? [0, 0];
    if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
  }
  xs.sort((a, b) => a - b);
  const spans: Span[] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) spans.push([xs[k] ?? 0, xs[k + 1] ?? 0]);
  return spans;
}

function discSpans(poly: readonly Point[], y: number, radius: number): Span[] {
  return poly.flatMap(([vx, vy]): Span[] => {
    const dy = y - vy;
    if (Math.abs(dy) > radius) return [];
    const half = Math.sqrt(radius * radius - dy * dy);
    return [[vx - half, vx + half]];
  });
}

function fillSpans(mask: Uint8Array, w: number, y: number, spans: readonly Span[]): void {
  for (const [lo, hi] of spans) {
    const x0 = Math.max(0, Math.ceil(lo - 0.5));
    const x1 = Math.min(w - 1, Math.floor(hi - 0.5));
    for (let x = x0; x <= x1; x += 1) mask[y * w + x] = 1;
  }
}

function protectedMask(w: number, h: number, lm640: Float32Array): Uint8Array {
  const oval = FACE_OVAL.map((id): Point => [(lm640[id * 2] ?? 0) * w, (lm640[id * 2 + 1] ?? 0) * h]);
  const xs = oval.map((p) => p[0]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const bottom = Math.max(...oval.map((p) => p[1]));
  const faceWidth = right - left;
  const dilation = OVAL_DILATION * faceWidth;
  const neckHalf = (NECK_WIDTH * faceWidth) / 2;
  const centreX = (left + right) / 2;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const cy = y + 0.5;
    const neck: Span[] = cy >= bottom ? [[centreX - neckHalf, centreX + neckHalf]] : [];
    fillSpans(mask, w, y, [...interiorSpans(oval, cy), ...discSpans(oval, cy, dilation), ...neck]);
  }
  return mask;
}

function floodFill(px: Pixels, plane: Plane, guard: Uint8Array): Uint8Array {
  const { width: w, height: h } = px;
  const removed = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const push = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (removed[i] === 1 || guard[i] === 1) return;
    const isClear = (px.data[i * 4 + 3] ?? 0) <= OPAQUE_MIN;
    if (!isClear && planeDistance(px, plane, x, y) >= FILL_DISTANCE) return;
    removed[i] = 1;
    stack[top++] = i;
  };
  for (let x = 0; x < w; x += 1) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y += 1) {
    push(0, y);
    push(w - 1, y);
  }
  while (top > 0) {
    const i = stack[--top] ?? 0;
    const x = i % w;
    const y = (i - x) / w;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  return removed;
}

function feather(px: Pixels, removed: Uint8Array): Pixels {
  const { width: w, height: h } = px;
  const alpha = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i += 1) alpha[i] = removed[i] === 1 ? 0 : (px.data[i * 4 + 3] ?? 0);
  const data = new Uint8ClampedArray(px.data);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let cut = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = Math.min(w - 1, Math.max(0, x + dx));
          const ny = Math.min(h - 1, Math.max(0, y + dy));
          sum += alpha[ny * w + nx] ?? 0;
          cut += removed[ny * w + nx] ?? 0;
          n += 1;
        }
      }
      const isEdge = cut > 0 && cut < n;
      data[(y * w + x) * 4 + 3] = isEdge ? Math.round(sum / n) : (alpha[y * w + x] ?? 0);
    }
  }
  return { data, width: w, height: h };
}

export function removeBackground(px: Pixels, lm640: Float32Array): BackgroundResult {
  const { plane, count } = fitPlane(px);
  const residual = meanResidual(px, plane, count);
  if (!(residual <= MAX_RESIDUAL)) return Object.freeze({ pixels: px, applied: false, residual });
  const removed = floodFill(px, plane, protectedMask(px.width, px.height, lm640));
  return Object.freeze({ pixels: feather(px, removed), applied: true, residual });
}
