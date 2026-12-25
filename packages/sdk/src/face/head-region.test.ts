import { describe, expect, it } from "vitest";
import { fixtureLandmarks } from "../testing/fixture";
import { CHIN, FACE_OVAL, FOREHEAD } from "./indices";
import { HEAD_POINTS, headRegion } from "./head-region";

type Pt = readonly [number, number];

const SIZE = 640;
const CUT = 0.15;
const LATERAL = 0.9;
const NECK = 0.35;
const FALLBACK_HALF_WIDTH = 0.675;
const FALLBACK_TOP = 1.7;
const PAD = 6;
const SLACK = 1.5;

const lm = Float32Array.from(fixtureLandmarks(), (v) => v * SIZE);
const at = (pts: Float32Array, i: number): Pt => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];

const oval = FACE_OVAL.map((i) => at(lm, i));
const centre: Pt = [oval.reduce((s, p) => s + p[0], 0) / oval.length, oval.reduce((s, p) => s + p[1], 0) / oval.length];
const [chin, top] = [at(lm, CHIN), at(lm, FOREHEAD)];
const height = Math.hypot(chin[0] - top[0], chin[1] - top[1]);
const down: Pt = [(chin[0] - top[0]) / height, (chin[1] - top[1]) / height];
const side: Pt = [-down[1], down[0]];
const faceWidth = Math.max(...oval.map((p) => dot(sub(p, centre), side))) - Math.min(...oval.map((p) => dot(sub(p, centre), side)));
/** Depth below the chin in face heights, and lateral offset from the face centre in px. */
const depth = (p: Pt): number => dot(sub(p, chin), down) / height;
const lateral = (p: Pt): number => Math.abs(dot(sub(p, centre), side));

const points = (contour: Float32Array): readonly Pt[] => Array.from({ length: contour.length / 2 }, (_, k) => at(contour, k));

function inside(p: Pt, poly: readonly Pt[]): boolean {
  let hit = false;
  poly.forEach((a, k) => {
    const b = poly[(k + 1) % poly.length] ?? a;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) hit = !hit;
  });
  return hit;
}

function mask(paint: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) out[y * SIZE + x] = paint(x + 0.5, y + 0.5) ? 255 : 0;
  return out;
}

const inOval = (x: number, y: number): boolean => inside([x, y], oval);
const hairTop = top[1] - 0.45 * height;
const inHair = (x: number, y: number): boolean => ((x - centre[0]) / (0.62 * faceWidth)) ** 2 + ((y - (top[1] + 0.05 * height)) / (0.5 * height)) ** 2 <= 1;
const inNeck = (x: number, y: number): boolean => Math.abs(x - chin[0]) < 0.22 * faceWidth && y > chin[1] - 0.2 * height;
const inShoulders = (x: number, y: number): boolean => y > chin[1] + 0.35 * height;

function expectSane(contour: Float32Array): void {
  const pts = points(contour);
  expect(pts).toHaveLength(HEAD_POINTS);
  oval.forEach((p) => expect(inside(p, pts)).toBe(true));
  const angles = pts.map((p) => Math.atan2(p[1] - centre[1], p[0] - centre[0]));
  const turns = angles.map((a, k) => {
    const next = angles[(k + 1) % angles.length] ?? a;
    return (next - a + 4 * Math.PI) % (2 * Math.PI);
  });
  turns.forEach((t) => expect(t).toBeLessThan(Math.PI / 4));
  pts.forEach(([x, y]) => {
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(SIZE);
    expect(y).toBeLessThanOrEqual(SIZE);
  });
}

describe("headRegion", () => {
  it("wraps the hair and face of a cut-out head and leaves the shoulders out", () => {
    const contour = headRegion(mask((x, y) => inOval(x, y) || inHair(x, y) || inNeck(x, y) || inShoulders(x, y)), SIZE, lm);
    expectSane(contour);
    const pts = points(contour);
    const highest = Math.min(...pts.map((p) => p[1]));
    expect(Math.abs(highest - (hairTop - PAD))).toBeLessThan(4);
    pts.forEach((p) => {
      expect(depth(p)).toBeLessThanOrEqual(CUT + SLACK / height);
      expect(lateral(p)).toBeLessThanOrEqual(LATERAL * faceWidth + PAD + SLACK);
      if (depth(p) > 0) expect(lateral(p)).toBeLessThanOrEqual(NECK * faceWidth + PAD + SLACK);
    });
    expect(pts.some((p) => depth(p) > CUT - 0.03)).toBe(true);
  });

  it("takes a soft, semi-transparent hair fringe into the moving head", () => {
    const FRINGE = 8;
    const alpha = new Uint8Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        if (inOval(px, py) || inHair(px, py)) alpha[y * SIZE + x] = 255;
        else if (inHair(px, py + FRINGE) || inHair(px + FRINGE, py) || inHair(px - FRINGE, py)) alpha[y * SIZE + x] = 40;
      }
    }
    const pts = points(headRegion(alpha, SIZE, lm));
    expectSane(Float32Array.from(pts.flat()));
    const highest = Math.min(...pts.map((p) => p[1]));
    expect(highest).toBeLessThanOrEqual(hairTop - FRINGE - PAD + 4);
  });

  it("keeps a loose strand that sits a few pixels off the hair", () => {
    const [GAP, WIDTH] = [4, 5];
    const hairGrownBy = (px: number, x: number, y: number): boolean =>
      ((x - centre[0]) / (0.62 * faceWidth + px)) ** 2 + ((y - (top[1] + 0.05 * height)) / (0.5 * height + px)) ** 2 <= 1;
    const alpha = mask((x, y) => inOval(x, y) || inHair(x, y));
    for (let y = 0; y < top[1]; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        if (hairGrownBy(GAP + WIDTH, x + 0.5, y + 0.5) && !hairGrownBy(GAP, x + 0.5, y + 0.5)) alpha[y * SIZE + x] = 40;
      }
    }
    const pts = points(headRegion(alpha, SIZE, lm));
    const highest = Math.min(...pts.map((p) => p[1]));
    expect(highest).toBeLessThanOrEqual(hairTop - GAP - WIDTH - PAD + 3);
  });

  it("leaves a faint patch that does not touch the head out of it", () => {
    const GAP = 14;
    const head = (x: number, y: number): boolean => inOval(x, y) || inHair(x, y);
    const inPatch = (x: number, y: number): boolean =>
      x > centre[0] + 0.62 * faceWidth + GAP && x < centre[0] + 0.88 * faceWidth && y > top[1] - 0.2 * height && y < top[1] + 0.3 * height;
    const clean = mask(head);
    const residue = Uint8Array.from(clean);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) if (!head(x + 0.5, y + 0.5) && inPatch(x + 0.5, y + 0.5)) residue[y * SIZE + x] = 40;
    }
    expect(residue.some((a) => a === 40)).toBe(true);
    const expected = headRegion(clean, SIZE, lm);
    const actual = headRegion(residue, SIZE, lm);
    const drift = Math.max(...Array.from(actual, (v, k) => Math.abs(v - (expected[k] ?? 0))));
    expect(drift).toBeLessThan(0.5);
  });

  it("falls back to an ellipse around the face on an opaque image", () => {
    const contour = headRegion(null, SIZE, lm);
    expectSane(contour);
    const pts = points(contour);
    pts.forEach((p) => {
      expect(lateral(p)).toBeLessThanOrEqual(FALLBACK_HALF_WIDTH * faceWidth + PAD + SLACK);
      expect(depth(p)).toBeLessThanOrEqual(CUT + SLACK / height);
    });
    const highest = Math.max(...pts.map((p) => -depth(p)));
    expect(highest * height).toBeLessThanOrEqual(FALLBACK_TOP * height + PAD + SLACK);
    expect(highest).toBeGreaterThan(FALLBACK_TOP - 0.06);
  });

  it("cuts long hair at the chin line and keeps below-chin points within the neck width", () => {
    const longHair = (x: number, y: number): boolean => Math.abs(x - centre[0]) < 0.75 * faceWidth && y > hairTop && y < SIZE;
    const pts = points(headRegion(mask((x, y) => inOval(x, y) || longHair(x, y)), SIZE, lm));
    expect(pts).toHaveLength(HEAD_POINTS);
    pts.forEach((p) => {
      expect(depth(p)).toBeLessThanOrEqual(CUT + SLACK / height);
      if (depth(p) > 0) expect(lateral(p)).toBeLessThanOrEqual(NECK * faceWidth + PAD + SLACK);
    });
  });

  it("stays on the canvas when the hair runs off its top edge", () => {
    const tall = (x: number, y: number): boolean => inOval(x, y) || (Math.abs(x - centre[0]) < 0.5 * faceWidth && y < chin[1] - 0.3 * height);
    expectSane(headRegion(mask(tall), SIZE, lm));
  });

  it("still encloses the face when the mask is empty", () => {
    expectSane(headRegion(new Uint8Array(SIZE * SIZE), SIZE, lm));
  });

  it("rejects a mask of the wrong size", () => {
    expect(() => headRegion(new Uint8Array(10), SIZE, lm)).toThrow(RangeError);
  });
});
