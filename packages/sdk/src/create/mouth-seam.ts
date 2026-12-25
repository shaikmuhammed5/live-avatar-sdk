import { LANDMARK_FLOATS } from "../core/landmarks-codec.js";
import { LIPS_INNER_LOWER, LIPS_INNER_UPPER, MOUTH_CORNERS } from "../face/indices.js";
import type { Pixels } from "./pixels.js";

/** Search reach above and below the seam, x mouth width. */
const SEARCH = 0.12;
/** Largest shift, x mouth width. */
const CAP = 0.1;
const MIN_SHIFT_PX = 1;
/** Darkest blurred luminance must sit this far (0..1) below the column median: photo lip seams on the 54 starters measure 0.04-0.2, drawn ink lines 0.25+. */
const MIN_CONTRAST = 0.2;
/** Rows within this share of the contrast above the darkest row belong to the dark line. */
const DARK_SHARE = 0.35;
const MIN_COLUMNS = 5;
const OUTLIER_PX = 1.5;
const OUTLIER_RATIO = 2.5;
/** Landmarks this far (x mouth width) from the inner lips keep their place; nearer ones take a smoothstep share of the shift (slope <= 1.5 x CAP / CARRY, so nothing folds). */
const CARRY = 0.3;
/** Across, the carry is full within the mouth corners and fades out by this many mouth half-widths from the mouth centre. */
const CARRY_SIDE = 1.2;

type Pt = readonly [number, number];
type Curve = (x: number) => number;

const at = (pts: Float32Array, i: number): Pt => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];

/** Luminance (0..1) averaged over three columns around x at row y, clamped to the image. */
function luminance(px: Pixels, x: number, y: number): number {
  const row = Math.min(px.height - 1, Math.max(0, y));
  let sum = 0;
  for (let dx = -1; dx <= 1; dx += 1) {
    const i = (row * px.width + Math.min(px.width - 1, Math.max(0, x + dx))) * 4;
    sum += 0.2126 * (px.data[i] ?? 0) + 0.7152 * (px.data[i + 1] ?? 0) + 0.0722 * (px.data[i + 2] ?? 0);
  }
  return sum / 3 / 255;
}

/** Centre (image px) of the darkest line within reach of the seam in column x, after a [1, 2, 1] vertical blur; null when the contrast is low. */
function darkLine(px: Pixels, x: number, seam: number, reach: number): number | null {
  const col = Math.round(x - 0.5);
  const [y0, y1] = [Math.max(0, Math.floor(seam - reach)), Math.min(px.height - 1, Math.ceil(seam + reach))];
  const rows = Array.from({ length: y1 - y0 + 1 }, (_, k) => y0 + k);
  const blur = rows.map((y) => (luminance(px, col, y - 1) + 2 * luminance(px, col, y) + luminance(px, col, y + 1)) / 4);
  const median = [...blur].sort((a, b) => a - b)[Math.floor(blur.length / 2)] ?? 0;
  const low = Math.min(...blur);
  if (median - low < MIN_CONTRAST) return null;
  const limit = low + DARK_SHARE * (median - low);
  const darkest = blur.indexOf(low);
  let [top, bottom] = [darkest, darkest];
  while (top > 0 && (blur[top - 1] ?? 1) <= limit) top -= 1;
  while (bottom < blur.length - 1 && (blur[bottom + 1] ?? 1) <= limit) bottom += 1;
  let [weight, moment] = [0, 0];
  for (let k = top; k <= bottom; k += 1) {
    const w = limit - (blur[k] ?? limit) + 1e-6;
    weight += w;
    moment += w * ((rows[k] ?? 0) + 0.5);
  }
  return moment / weight;
}

/** Least-squares y = a + b t + c t^2, t = (x - cx) / scale; null when the system is singular. */
function fitQuadratic(pts: readonly Pt[], cx: number, scale: number): Curve | null {
  const s = new Float64Array(5);
  const r = new Float64Array(3);
  pts.forEach(([x, y]) => {
    const t = (x - cx) / scale;
    for (let p = 0; p < 5; p += 1) s[p] = (s[p] ?? 0) + t ** p;
    for (let p = 0; p < 3; p += 1) r[p] = (r[p] ?? 0) + y * t ** p;
  });
  const m = (i: number, j: number): number => s[i + j] ?? 0;
  const det3 = (c: (i: number, j: number) => number): number =>
    c(0, 0) * (c(1, 1) * c(2, 2) - c(1, 2) * c(2, 1)) - c(0, 1) * (c(1, 0) * c(2, 2) - c(1, 2) * c(2, 0)) + c(0, 2) * (c(1, 0) * c(2, 1) - c(1, 1) * c(2, 0));
  const det = det3(m);
  if (Math.abs(det) < 1e-9) return null;
  const [a, b, c] = [0, 1, 2].map((k) => det3((i, j) => (j === k ? (r[i] ?? 0) : m(i, j))) / det);
  return (x) => {
    const t = (x - cx) / scale;
    return (a ?? 0) + (b ?? 0) * t + (c ?? 0) * t * t;
  };
}

/** Quadratic through the dark-line centres, refitted once without columns that miss it by more than OUTLIER_RATIO x the median miss. */
function seamCurve(pts: readonly Pt[], cx: number, scale: number): Curve | null {
  const first = pts.length >= MIN_COLUMNS ? fitQuadratic(pts, cx, scale) : null;
  if (!first) return null;
  const miss = pts.map(([x, y]) => Math.abs(y - first(x)));
  const median = [...miss].sort((a, b) => a - b)[Math.floor(miss.length / 2)] ?? 0;
  const kept = pts.filter((_, k) => (miss[k] ?? 0) <= Math.max(OUTLIER_PX, OUTLIER_RATIO * median));
  return kept.length === pts.length || kept.length < MIN_COLUMNS ? first : fitQuadratic(kept, cx, scale);
}

/** y at x on the polyline through points sorted by x, flat beyond its ends. */
function lineAt(line: readonly Pt[], x: number): number {
  const k = line.findIndex((p) => p[0] >= x);
  if (k <= 0) return (k === 0 ? line[0] : line[line.length - 1])?.[1] ?? 0;
  const [a, b] = [line[k - 1] ?? [0, 0], line[k] ?? [0, 0]];
  return b[0] > a[0] ? a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]) : b[1];
}

const smoothstep = (edge: number, x: number): number => {
  const t = Math.min(1, Math.max(0, x / edge));
  return t * t * (3 - 2 * t);
};

/**
 * Inner-lip points move by their column's shift; other landmarks by that shift (interpolated at their x) times a falloff
 * with distance from the inner lips and a falloff across, from the mouth corners to CARRY_SIDE mouth half-widths.
 */
function carry(landmarksPx: Float32Array, columns: readonly Pt[], reach: number): Float32Array {
  const [l, r] = MOUTH_CORNERS.map((i) => at(landmarksPx, i));
  const [centre, half] = [((l?.[0] ?? 0) + (r?.[0] ?? 0)) / 2, Math.max(Math.abs((l?.[0] ?? 0) - (r?.[0] ?? 0)) / 2, 1e-6)];
  const across = (x: number): number => 1 - smoothstep(CARRY_SIDE - 1, Math.max(0, Math.abs(x - centre) / half - 1));
  const out = Float32Array.from(landmarksPx);
  const inner = new Set([...LIPS_INNER_UPPER, ...LIPS_INNER_LOWER]);
  const byX = (pts: readonly Pt[]): readonly Pt[] => [...pts].sort((a, b) => a[0] - b[0]);
  const [shifts, upper, lower] = [byX(columns), byX(LIPS_INNER_UPPER.map((i) => at(landmarksPx, i))), byX(LIPS_INNER_LOWER.map((i) => at(landmarksPx, i)))];
  for (let i = 0; i < landmarksPx.length / 2; i += 1) {
    const [x, y] = at(landmarksPx, i);
    if (inner.has(i)) continue;
    const gap = Math.max(0, lineAt(upper, x) - y, y - lineAt(lower, x));
    out[i * 2 + 1] = y + lineAt(shifts, x) * (1 - smoothstep(reach, gap)) * across(x);
  }
  LIPS_INNER_UPPER.forEach((u, k) => {
    new Set([u, LIPS_INNER_LOWER[k] ?? u]).forEach((i) => (out[i * 2 + 1] = (landmarksPx[i * 2 + 1] ?? 0) + (columns[k]?.[1] ?? 0)));
  });
  return out;
}

/**
 * Snaps the inner-lip seam onto the drawn mouth line: per inner-lip column, the darkest line within 0.12 x mouth width,
 * fitted with a quadratic; upper and lower inner points shift together by up to 0.1 x mouth width, and landmarks within
 * 0.3 x mouth width of the inner lips and 1.2 mouth half-widths of the mouth centre follow with a smooth falloff. Returns new landmarks (image px); a copy of the input
 * when the contrast is low or the mean shift is under 1 px.
 */
export function refineMouthSeam(pixels: Pixels, landmarksPx: Float32Array): Float32Array {
  if (landmarksPx.length !== LANDMARK_FLOATS) throw new RangeError(`landmarks must hold ${LANDMARK_FLOATS} floats`);
  const out = Float32Array.from(landmarksPx);
  const [l, r] = MOUTH_CORNERS.map((i) => at(landmarksPx, i));
  const width = Math.hypot((l?.[0] ?? 0) - (r?.[0] ?? 0), (l?.[1] ?? 0) - (r?.[1] ?? 0));
  const seams = LIPS_INNER_UPPER.map((u, k): Pt => {
    const [pu, pl] = [at(landmarksPx, u), at(landmarksPx, LIPS_INNER_LOWER[k] ?? u)];
    return [(pu[0] + pl[0]) / 2, (pu[1] + pl[1]) / 2];
  });
  const found = seams.flatMap(([x, y]): Pt[] => {
    const line = darkLine(pixels, x, y, SEARCH * width);
    return line === null ? [] : [[x, line]];
  });
  const cx = seams.reduce((s, [x]) => s + x, 0) / seams.length;
  const curve = width > 0 ? seamCurve(found, cx, width / 2) : null;
  if (!curve) return out;
  const cap = CAP * width;
  const shifts = seams.map(([x, y]) => Math.max(-cap, Math.min(cap, curve(x) - y)));
  if (shifts.reduce((s, d) => s + Math.abs(d), 0) / shifts.length < MIN_SHIFT_PX) return out;
  return carry(landmarksPx, seams.map(([x], k): Pt => [x, shifts[k] ?? 0]), CARRY * width);
}
