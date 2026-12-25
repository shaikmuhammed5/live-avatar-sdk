import { describe, expect, it } from "vitest";
import { buildRig, type Rig } from "./rig";
import { HEAD_POINTS, headRegion } from "./head-region";
import { fixtureLandmarks } from "../testing/fixture";
import { FACE_OVAL, LEFT_EYE, LIPS_INNER_LOWER, LIPS_INNER_UPPER, RIGHT_EYE, type EyeIndices } from "./indices";

const SIZE = 640;
const SPLIT = [95, 88, 178, 87, 14, 317, 402, 318, 324];
const CORNERS = new Set([78, 308]);
const HEAD_START = 478 + SPLIT.length;
const OUTER_START = HEAD_START + HEAD_POINTS;
const BORDER_START = OUTER_START + HEAD_POINTS;
const BORDER_COUNT = HEAD_POINTS + 4;
const GRID = 8;
const GRID_OFFSET = [0.37, 0.61] as const;

type Pt = readonly [number, number];

const pos = (rig: Rig, i: number): Pt => [rig.positions[i * 2] ?? NaN, rig.positions[i * 2 + 1] ?? NaN];
const lm = (l: Float32Array, i: number, size = SIZE): Pt => [(l[i * 2] ?? NaN) * size, (l[i * 2 + 1] ?? NaN) * size];

function triangles(rig: Rig): (readonly [number, number, number])[] {
  const out: (readonly [number, number, number])[] = [];
  for (let t = 0; t < rig.indices.length; t += 3) {
    out.push([rig.indices[t] ?? -1, rig.indices[t + 1] ?? -1, rig.indices[t + 2] ?? -1]);
  }
  return out;
}

function triArea(a: Pt, b: Pt, c: Pt): number {
  return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
}

function polygonArea(pts: readonly Pt[]): number {
  const twice = pts.reduce((acc, p, k) => {
    const q = pts[(k + 1) % pts.length] ?? p;
    return acc + p[0] * q[1] - q[0] * p[1];
  }, 0);
  return Math.abs(twice) / 2;
}

const landmarksPx = (l: Float32Array): Float32Array => Float32Array.from(l, (v) => v * SIZE);

function ovalCentre(r: Rig): Pt {
  const oval = FACE_OVAL.map((i) => pos(r, i));
  return [oval.reduce((s, p) => s + p[0], 0) / oval.length, oval.reduce((s, p) => s + p[1], 0) / oval.length];
}

/** Oval extent across the face down axis (forehead 10 to chin 152). */
function faceWidth(r: Rig): number {
  const [top, chin] = [pos(r, 10), pos(r, 152)];
  const h = Math.hypot(chin[0] - top[0], chin[1] - top[1]);
  const side: Pt = [-(chin[1] - top[1]) / h, (chin[0] - top[0]) / h];
  const c = ovalCentre(r);
  const across = FACE_OVAL.map((i) => (pos(r, i)[0] - c[0]) * side[0] + (pos(r, i)[1] - c[1]) * side[1]);
  return Math.max(...across) - Math.min(...across);
}

/** Head contour of a cut-out portrait: a hair cap over the face, shoulders below the neck. */
function blobContour(): Float32Array {
  const pts = landmarksPx(fixtureLandmarks());
  const [top, chin] = [[pts[20] ?? 0, pts[21] ?? 0], [pts[304] ?? 0, pts[305] ?? 0]] as const;
  const h = chin[1] - top[1];
  const alpha = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const hair = ((x - top[0]) / (0.55 * h)) ** 2 + ((y - top[1] - 0.15 * h) / (0.75 * h)) ** 2 <= 1;
      const body = y > chin[1] + 0.3 * h || (Math.abs(x - chin[0]) < 0.2 * h && y > chin[1] - 0.2 * h);
      alpha[y * SIZE + x] = hair || body ? 255 : 0;
    }
  }
  return headRegion(alpha, SIZE, pts);
}

function contourRing(eye: EyeIndices): readonly number[] {
  return [eye.outer, ...eye.upper, eye.inner, ...[...eye.lower].reverse()];
}

const signed = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);

function inside(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  if (signed(a, b, c) === 0) return false;
  const s = [signed(a, b, p), signed(b, c, p), signed(c, a, p)];
  return s.every((v) => v >= 0) || s.every((v) => v <= 0);
}

/** Per off-lattice grid point over the canvas, how many triangles cover it (rasterized per triangle bounding box). */
function coverage(rig: Rig): Uint8Array {
  const n = Math.ceil(rig.size / GRID);
  const out = new Uint8Array(n * n);
  triangles(rig).forEach((t) => {
    const [a, b, c] = t.map((i) => pos(rig, i)) as [Pt, Pt, Pt];
    const lo = (v: number, o: number): number => Math.max(0, Math.ceil((v - o) / GRID));
    const hi = (v: number, o: number): number => Math.min(n - 1, Math.floor((v - o) / GRID));
    for (let gy = lo(Math.min(a[1], b[1], c[1]), GRID_OFFSET[1]); gy <= hi(Math.max(a[1], b[1], c[1]), GRID_OFFSET[1]); gy += 1) {
      for (let gx = lo(Math.min(a[0], b[0], c[0]), GRID_OFFSET[0]); gx <= hi(Math.max(a[0], b[0], c[0]), GRID_OFFSET[0]); gx += 1) {
        if (inside([GRID_OFFSET[0] + gx * GRID, GRID_OFFSET[1] + gy * GRID], a, b, c)) out[gy * n + gx] = (out[gy * n + gx] ?? 0) + 1;
      }
    }
  });
  return out;
}

describe("buildRig", () => {
  const landmarks = fixtureLandmarks();
  const rig = buildRig(landmarks, SIZE);
  const tris = triangles(rig);

  it("adds 9 split lower-lip vertices, a head ring, an outer ring and a border ring of 48, and the 4 canvas corners", () => {
    expect(rig.vertexCount).toBe(478 + 9 + 2 * HEAD_POINTS + BORDER_COUNT);
    expect(rig.positions.length).toBe(rig.vertexCount * 2);
    expect(rig.uvs.length).toBe(rig.vertexCount * 2);
    expect(rig.size).toBe(SIZE);
  });

  it("places landmark vertices in pixels", () => {
    for (let i = 0; i < 478; i += 1) {
      expect(pos(rig, i)[0]).toBeCloseTo(lm(landmarks, i)[0], 3);
      expect(pos(rig, i)[1]).toBeCloseTo(lm(landmarks, i)[1], 3);
    }
  });

  it("keeps every index in range and uvs equal to positions / size", () => {
    expect(rig.indices.length % 3).toBe(0);
    expect(Math.max(...rig.indices)).toBeLessThan(rig.vertexCount);
    rig.positions.forEach((v, k) => expect(rig.uvs[k]).toBeCloseTo(v / SIZE, 6));
  });

  it("duplicates the inner lower lip except the corners", () => {
    expect(rig.innerUpper).toEqual(LIPS_INNER_UPPER);
    expect(rig.innerLower).toEqual([78, ...SPLIT.map((_, k) => 478 + k), 308]);
    SPLIT.forEach((src, k) => expect(pos(rig, 478 + k)).toEqual(pos(rig, src)));
  });

  it("never joins the inner upper lip to a split lower-lip vertex", () => {
    const upper = new Set(LIPS_INNER_UPPER.filter((i) => !CORNERS.has(i)));
    const dups = new Set(SPLIT.map((_, k) => 478 + k));
    const bad = tris.filter((t) => t.some((i) => upper.has(i)) && t.some((i) => dups.has(i)));
    expect(bad).toEqual([]);
  });

  it("moves the lower lip triangles onto the duplicates", () => {
    const used = new Set(rig.indices);
    SPLIT.forEach((_, k) => expect(used.has(478 + k)).toBe(true));
    const lowerOnly = tris.filter((t) => t.some((i) => LIPS_INNER_LOWER.includes(i) && !CORNERS.has(i)));
    lowerOnly.forEach((t) => expect(t.some((i) => LIPS_INNER_UPPER.includes(i) && !CORNERS.has(i))).toBe(true));
  });

  it.each([
    ["right", RIGHT_EYE],
    ["left", LEFT_EYE],
  ])("tiles the %s eye opening without gaps or overlaps", (_name, eye) => {
    const region = new Set([...contourRing(eye), ...eye.iris]);
    const eyeTris = tris.filter((t) => t.every((i) => region.has(i)));
    const covered = eyeTris.reduce((acc, [a, b, c]) => acc + triArea(pos(rig, a), pos(rig, b), pos(rig, c)), 0);
    const opening = polygonArea(contourRing(eye).map((i) => pos(rig, i)));
    expect(Math.abs(covered - opening) / opening).toBeLessThan(0.01);
    expect(eyeTris.some((t) => t.includes(eye.iris[0] ?? -1))).toBe(true);
  });

  it.each([
    ["iris ring inside the opening", 0.1, 0, 5],
    ["iris centre outside the opening", 0.2, -0.02, 0],
  ])("still tiles the eye with the %s", (_name, ringRatio, centreShift, expectedIris) => {
    const moved = Float32Array.from(landmarks);
    const [cx, cy] = [moved[468 * 2] ?? 0, (moved[468 * 2 + 1] ?? 0) + centreShift];
    const r = ringRatio * Math.abs((moved[133 * 2] ?? 0) - (moved[33 * 2] ?? 0));
    moved.set([cx, cy, cx + r, cy, cx, cy + r, cx - r, cy, cx, cy - r], 468 * 2);
    const other = buildRig(moved, SIZE);
    const region = new Set([...contourRing(RIGHT_EYE), ...RIGHT_EYE.iris]);
    const eyeTris = triangles(other).filter((t) => t.every((i) => region.has(i)));
    const covered = eyeTris.reduce((acc, [a, b, c]) => acc + triArea(pos(other, a), pos(other, b), pos(other, c)), 0);
    const opening = polygonArea(contourRing(RIGHT_EYE).map((i) => pos(other, i)));
    expect(Math.abs(covered - opening) / opening).toBeLessThan(0.01);
    expect(RIGHT_EYE.iris.filter((i) => eyeTris.some((t) => t.includes(i))).length).toBe(expectedIris);
  });

  it("puts the head contour (opaque fallback by default) on the head ring", () => {
    const fallback = headRegion(null, SIZE, landmarksPx(landmarks));
    for (let k = 0; k < HEAD_POINTS; k += 1) expect(pos(rig, HEAD_START + k)).toEqual([fallback[k * 2], fallback[k * 2 + 1]]);
    const blob = blobContour();
    const custom = buildRig(landmarks, SIZE, blob);
    for (let k = 0; k < HEAD_POINTS; k += 1) expect(pos(custom, HEAD_START + k)).toEqual([blob[k * 2], blob[k * 2 + 1]]);
  });

  it("offsets the outer ring 0.12 face widths out from the head ring along rays from the oval centroid, less only at the canvas edge", () => {
    const c = ovalCentre(rig);
    const width = faceWidth(rig);
    let full = 0;
    for (let k = 0; k < HEAD_POINTS; k += 1) {
      const [h, o, b] = [pos(rig, HEAD_START + k), pos(rig, OUTER_START + k), pos(rig, BORDER_START + k)];
      const [rh, ro] = [Math.hypot(h[0] - c[0], h[1] - c[1]), Math.hypot(o[0] - c[0], o[1] - c[1])];
      expect(ro - rh).toBeLessThanOrEqual(0.12 * width + 1e-3);
      expect(ro - rh).toBeGreaterThan(0.5);
      full += Math.abs(ro - rh - 0.12 * width) < 1e-3 ? 1 : 0;
      [o, b].forEach((p) => expect(Math.atan2(p[1] - c[1], p[0] - c[0])).toBeCloseTo(Math.atan2(h[1] - c[1], h[0] - c[0]), 4));
    }
    expect(full).toBeGreaterThan(HEAD_POINTS / 2);
  });

  it("zips oval to head ring, then joins head ring, outer ring and border along shared rays (plus the corners)", () => {
    const zone = (i: number): number => (i < HEAD_START ? 0 : i < OUTER_START ? 1 : i < BORDER_START ? 2 : 3);
    const generated = tris.filter((t) => t.some((i) => i >= HEAD_START));
    const span = (lo: number, hi: number) => generated.filter((t) => Math.min(...t.map(zone)) === lo && Math.max(...t.map(zone)) === hi);
    expect(span(0, 1)).toHaveLength(FACE_OVAL.length + HEAD_POINTS);
    expect(span(1, 2)).toHaveLength(2 * HEAD_POINTS);
    expect(span(2, 3)).toHaveLength(2 * HEAD_POINTS + 4);
    expect(span(0, 1).length + span(1, 2).length + span(2, 3).length).toBe(generated.length);
    const oval = new Set(FACE_OVAL);
    span(0, 1).forEach((t) => t.filter((i) => i < HEAD_START).forEach((i) => expect(oval.has(i)).toBe(true)));
  });

  it("places the border ring and the 4 corners on the canvas edges", () => {
    const border = Array.from({ length: BORDER_COUNT }, (_, k) => pos(rig, BORDER_START + k));
    border.forEach(([x, y]) => {
      expect([x, y].some((v) => v === 0 || v === SIZE)).toBe(true);
      [x, y].forEach((v) => expect(v >= 0 && v <= SIZE).toBe(true));
    });
    expect(border.slice(HEAD_POINTS)).toEqual([[0, 0], [SIZE, 0], [SIZE, SIZE], [0, SIZE]]);
  });

  it.each([
    ["the opaque fallback", () => buildRig(landmarks, SIZE)],
    ["a cut-out head contour", () => buildRig(landmarks, SIZE, blobContour())],
    ["a face near the top edge", () => buildRig(Float32Array.from(landmarks, (v, k) => (k % 2 === 1 ? v - 0.2 : v)), SIZE)],
    ["a face near the left edge", () => buildRig(Float32Array.from(landmarks, (v, k) => (k % 2 === 0 ? v - 0.22 : v)), SIZE)],
  ])("winds every generated triangle like the face mesh with positive area and covers the canvas once, for %s", (_name, make) => {
    const r = make();
    const own = triangles(r).filter((t) => t.some((i) => i >= HEAD_START || RIGHT_EYE.iris.includes(i) || LEFT_EYE.iris.includes(i)));
    own.forEach((t) => {
      const [a, b, c] = t.map((i) => pos(r, i)) as [Pt, Pt, Pt];
      expect(signed(a, b, c)).toBeLessThan(-1e-3);
    });
    for (let i = HEAD_START; i < BORDER_START; i += 1) pos(r, i).forEach((v) => expect(v >= 0 && v <= SIZE).toBe(true));
    expect(coverage(r).every((c) => c === 1)).toBe(true);
  });

  it("measures pivot, face scale and mouth width in pixels", () => {
    const chin = lm(landmarks, 152);
    const faceHeight = Math.hypot(chin[0] - lm(landmarks, 10)[0], chin[1] - lm(landmarks, 10)[1]);
    expect(rig.pivot[0]).toBeCloseTo(chin[0], 3);
    expect(rig.pivot[1]).toBeCloseTo(chin[1] + 0.35 * faceHeight, 3);
    expect(rig.faceScale).toBeCloseTo(0.148 * SIZE, 1);
    const [a, b] = [lm(landmarks, 61), lm(landmarks, 291)];
    expect(rig.mouthWidth).toBeCloseTo(Math.hypot(a[0] - b[0], a[1] - b[1]), 3);
  });

  it("scales with size", () => {
    const half = buildRig(landmarks, SIZE / 2);
    expect(half.faceScale).toBeCloseTo(rig.faceScale / 2, 3);
    expect(pos(half, 152)[1]).toBeCloseTo(pos(rig, 152)[1] / 2, 3);
    expect(half.indices.length).toBe(rig.indices.length);
  });

  it("returns a frozen rig with fresh arrays and leaves the input untouched", () => {
    const copy = Float32Array.from(landmarks);
    const again = buildRig(landmarks, SIZE);
    expect(landmarks).toEqual(copy);
    expect(Object.isFrozen(rig)).toBe(true);
    expect(Object.isFrozen(rig.weights)).toBe(true);
    expect(again.positions).not.toBe(rig.positions);
    expect(again.indices).not.toBe(rig.indices);
    expect(again.weights.jaw).not.toBe(rig.weights.jaw);
  });

  it("rejects landmarks of the wrong length or a bad size", () => {
    expect(() => buildRig(new Float32Array(10), SIZE)).toThrow(/landmarks/);
    expect(() => buildRig(landmarks, 0)).toThrow(/size/);
  });
});
