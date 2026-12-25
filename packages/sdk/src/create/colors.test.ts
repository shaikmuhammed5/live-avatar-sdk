import { describe, expect, it } from "vitest";
import { fixtureLandmarks } from "../testing/fixture";
import { LEFT_EYE, LIP_COLOR_PAIRS, LIPS_INNER_LOWER, LIPS_INNER_UPPER, RIGHT_EYE } from "../face/indices";
import { CROP_SIZE } from "./crop";
import { detectTeethVisible, sampleColors } from "./colors";
import type { Pixels } from "./pixels";

const SKIN: Rgb = [217, 167, 130];
const MOUTH_GAP_OPEN = 0.03;

type Rgb = readonly [number, number, number];

function blank(color: Rgb): Pixels {
  const data = new Uint8ClampedArray(CROP_SIZE * CROP_SIZE * 4);
  for (let i = 0; i < CROP_SIZE * CROP_SIZE; i += 1) data.set([...color, 255], i * 4);
  return { data, width: CROP_SIZE, height: CROP_SIZE };
}

function disc(px: Pixels, cx: number, cy: number, radius: number, color: Rgb): void {
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y += 1) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
      if (Math.hypot(x - cx, y - cy) <= radius) px.data.set([...color, 255], (y * px.width + x) * 4);
    }
  }
}

function pointAt(lm: Float32Array, i: number): readonly [number, number] {
  return [(lm[i * 2] ?? 0) * CROP_SIZE, (lm[i * 2 + 1] ?? 0) * CROP_SIZE];
}

function paintLips(px: Pixels, lm: Float32Array, color: Rgb): void {
  for (const [a, b] of LIP_COLOR_PAIRS) {
    const [ax, ay] = pointAt(lm, a);
    const [bx, by] = pointAt(lm, b);
    disc(px, (ax + bx) / 2, (ay + by) / 2, 2, color);
  }
}

function paintEyes(px: Pixels, lm: Float32Array, color: Rgb): void {
  for (const eye of [RIGHT_EYE, LEFT_EYE]) {
    const [ox, oy] = pointAt(lm, eye.outer);
    const [ix, iy] = pointAt(lm, eye.inner);
    for (let k = 0; k < 6; k += 1) {
      const t = (k + 0.5) / 6;
      disc(px, ox + (ix - ox) * t, oy + (iy - oy) * t, 1.5, color);
    }
  }
}

function hex(c: Rgb): string {
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function openMouth(lm: Float32Array, drop: number): Float32Array {
  const out = new Float32Array(lm);
  for (const id of LIPS_INNER_LOWER.slice(1, -1)) out[id * 2 + 1] = (out[id * 2 + 1] ?? 0) + drop;
  return out;
}

function paintInnerMouth(px: Pixels, lm: Float32Array, color: Rgb): void {
  const ys = [...LIPS_INNER_UPPER, ...LIPS_INNER_LOWER].map((id) => pointAt(lm, id)[1]);
  const xs = [...LIPS_INNER_UPPER, ...LIPS_INNER_LOWER].map((id) => pointAt(lm, id)[0]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y += 1) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x += 1) px.data.set([...color, 255], (y * px.width + x) * 4);
  }
}

describe("sampleColors", () => {
  it("returns the lip colour painted at the lip pair midpoints", () => {
    const lm = fixtureLandmarks();
    const px = blank(SKIN);
    paintLips(px, lm, [181, 101, 94]);
    expect(sampleColors(px, lm).lip).toBe("#b5655e");
  });

  it("uses the median so a single outlier pair does not shift the colour", () => {
    const lm = fixtureLandmarks();
    const px = blank(SKIN);
    paintLips(px, lm, [181, 101, 94]);
    const [a, b] = LIP_COLOR_PAIRS[0] ?? [0, 0];
    const [ax, ay] = pointAt(lm, a);
    const [bx, by] = pointAt(lm, b);
    disc(px, (ax + bx) / 2, (ay + by) / 2, 3, [0, 255, 0]);
    expect(sampleColors(px, lm).lip).toBe("#b5655e");
  });

  it("returns the brightest low-saturation eye sample", () => {
    const lm = fixtureLandmarks();
    const px = blank(SKIN);
    paintEyes(px, lm, [200, 198, 196]);
    const [x, y] = pointAt(lm, RIGHT_EYE.outer);
    const [ix, iy] = pointAt(lm, RIGHT_EYE.inner);
    disc(px, x + (ix - x) * (3.5 / 6), y + (iy - y) * (3.5 / 6), 1.5, [245, 243, 240]);
    expect(sampleColors(px, lm).eye).toBe(hex([245, 243, 240]));
  });

  it("falls back to #f2f2f2 when no eye sample is unsaturated", () => {
    const lm = fixtureLandmarks();
    const px = blank([200, 60, 40]);
    expect(sampleColors(px, lm).eye).toBe("#f2f2f2");
  });

  it("returns a frozen result", () => {
    const lm = fixtureLandmarks();
    expect(Object.isFrozen(sampleColors(blank(SKIN), lm))).toBe(true);
  });
});

describe("detectTeethVisible", () => {
  const baseLm = openMouth(fixtureLandmarks(), 0.02);
  const gap = Math.abs((baseLm[14 * 2 + 1] ?? 0) - (baseLm[13 * 2 + 1] ?? 0));
  const mouthWidth = Math.abs((baseLm[291 * 2] ?? 0) - (baseLm[61 * 2] ?? 0));

  it("sets up an open mouth above the gap threshold", () => {
    expect(gap).toBeGreaterThan(MOUTH_GAP_OPEN * mouthWidth);
  });

  it("is true for a white band inside an open inner loop", () => {
    const px = blank(SKIN);
    paintInnerMouth(px, baseLm, [250, 250, 248]);
    expect(detectTeethVisible(px, baseLm)).toBe(true);
  });

  it("is false for a dark mouth interior", () => {
    const px = blank(SKIN);
    paintInnerMouth(px, baseLm, [90, 31, 42]);
    expect(detectTeethVisible(px, baseLm)).toBe(false);
  });

  it("is false for a saturated bright interior", () => {
    const px = blank(SKIN);
    paintInnerMouth(px, baseLm, [255, 150, 150]);
    expect(detectTeethVisible(px, baseLm)).toBe(false);
  });

  it("is false when the lips are closed even if the interior is white", () => {
    const closed = new Float32Array(fixtureLandmarks());
    LIPS_INNER_LOWER.forEach((id, k) => {
      closed[id * 2 + 1] = closed[(LIPS_INNER_UPPER[k] ?? id) * 2 + 1] ?? 0;
    });
    const px = blank([250, 250, 248]);
    expect(detectTeethVisible(px, closed)).toBe(false);
  });
});
