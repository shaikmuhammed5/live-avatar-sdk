import { describe, expect, it } from "vitest";
import { buildRig } from "./rig";
import { computeWeights, innerLipLineY, lipBulge, smoothstep } from "./weights";
import { fixtureLandmarks } from "../testing/fixture";
import { FACE_OVAL, LEFT_BROW, LEFT_EYE, LIPS_INNER_LOWER, LIPS_INNER_UPPER, RIGHT_BROW, RIGHT_EYE, type EyeIndices } from "./indices";
import type { Rig } from "./rig";
import { JAW_DROP } from "./deform";

const SIZE = 640;
const DUP_14 = 478 + 4;
const RING1 = 487;
const RING_LENGTH = 48;
const RING2 = RING1 + RING_LENGTH;
const SOFT_LID = Math.fround(0.3);
const FLIP_TOLERANCE = 0.01;

type Tri = readonly [number, number, number];

function triangles(rig: Rig): Tri[] {
  return Array.from({ length: rig.indices.length / 3 }, (_, t): Tri => [
    rig.indices[t * 3] ?? 0,
    rig.indices[t * 3 + 1] ?? 0,
    rig.indices[t * 3 + 2] ?? 0,
  ]);
}

function signedArea(p: Float32Array, [a, b, c]: Tri): number {
  const [ax, ay, bx, by, cx, cy] = [a * 2, a * 2 + 1, b * 2, b * 2 + 1, c * 2, c * 2 + 1].map((k) => p[k] ?? 0) as number[];
  return ((bx! - ax!) * (cy! - ay!) - (cx! - ax!) * (by! - ay!)) / 2;
}

function moveDown(rig: Rig, weight: Float32Array, distance: number): Float32Array {
  return rig.positions.map((v, k) => (k % 2 === 1 ? v + (weight[(k - 1) / 2] ?? 0) * distance : v));
}

function flipped(rig: Rig, moved: Float32Array, tris: readonly Tri[]): Tri[] {
  return tris.filter((t) => {
    const rest = signedArea(rig.positions, t);
    const after = signedArea(moved, t);
    return rest * after < 0 && Math.abs(after) > FLIP_TOLERANCE * Math.abs(rest);
  });
}

const lidTravel = (rig: Rig, eye: EyeIndices): number =>
  (rig.positions[(eye.lower[3] ?? 0) * 2 + 1] ?? 0) - (rig.positions[(eye.upper[3] ?? 0) * 2 + 1] ?? 0);

describe("smoothstep", () => {
  it("clamps and eases between the edges", () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(1, 1, 1)).toBe(1);
  });
});

describe("rig weights", () => {
  const rig = buildRig(fixtureLandmarks(), SIZE);
  const w = rig.weights;

  it("opens the jaw below the mouth line only", () => {
    expect(w.jaw[152]).toBeCloseTo(0.12, 2);
    expect(w.jaw[17]).toBeGreaterThan(0.95);
    expect(w.jaw[DUP_14]).toBeGreaterThan(0.95);
    expect(w.jaw[13]).toBe(0);
    expect(w.jaw[1]).toBe(0);
    expect(w.jaw[10]).toBe(0);
  });

  it("opens the jaw fully without folding anything but the lip gap", () => {
    const upper = new Set(LIPS_INNER_UPPER.slice(1, -1));
    const originals = new Set(LIPS_INNER_LOWER.slice(1, -1));
    const isGap = (t: Tri): boolean => t.some((i) => upper.has(i)) && t.some((i) => originals.has(i));
    const moved = moveDown(rig, w.jaw, JAW_DROP * rig.mouthWidth);
    expect(flipped(rig, moved, triangles(rig).filter((t) => !isGap(t)))).toEqual([]);
  });

  it("never raises the jaw weight going up any column above the lips", () => {
    const landmarksPx = rig.positions.slice(0, 478 * 2);
    const [top, bottom] = [rig.positions[10 * 2 + 1] ?? 0, rig.positions[152 * 2 + 1] ?? 0];
    const columns = [250, 285, 300, 310, 320, 335, 352, 380];
    const rows = Array.from({ length: 60 }, (_, k) => top + ((bottom - top) * k) / 59);
    const probes = columns.flatMap((x) => rows.map((y) => [x, y]));
    const count = 478 + probes.length + 72;
    const positions = new Float32Array(count * 2);
    positions.set(landmarksPx);
    positions.set(probes.flat(), 478 * 2);
    const jaw = computeWeights(positions, { innerLower: LIPS_INNER_LOWER, vertexCount: count, ringStart: 478 + probes.length, ringLength: 0 }, landmarksPx).jaw;
    columns.forEach((_, c) => {
      const above = rows.filter((y) => y < innerLipLineY(landmarksPx, columns[c] ?? 0));
      const column = above.map((_, r) => jaw[478 + c * rows.length + r] ?? 0);
      column.slice(1).forEach((w, r) => expect(w).toBeGreaterThanOrEqual(column[r] ?? 0));
    });
  });

  it.each([61, 291, 78, 308])("lets mouth corner %i sag only about 8%%", (corner) => {
    expect(w.jaw[corner]).toBeGreaterThanOrEqual(0.05);
    expect(w.jaw[corner]).toBeLessThanOrEqual(0.15);
  });

  it("moves the lower lip with the full bulge at the centre and less toward the corners", () => {
    const lower = rig.innerLower.slice(1, 6).map((i) => w.jaw[i] ?? 0);
    lower.slice(1).forEach((v, k) => expect(v).toBeGreaterThan(lower[k] ?? 1));
    expect(lower[4]).toBeGreaterThan(0.95);
  });

  it("profiles the lip bulge as a rounded U: 1 at the centre, flat across the middle, 0 at and beyond the inner corners", () => {
    expect(lipBulge(0)).toBe(1);
    expect(lipBulge(1)).toBe(0);
    expect(lipBulge(-1.5)).toBe(0);
    const samples = Array.from({ length: 21 }, (_, k) => lipBulge(k / 20));
    samples.slice(1).forEach((g, k) => expect(g).toBeLessThanOrEqual(samples[k] ?? 0));
    expect(lipBulge(0.5)).toBeGreaterThan(0.8);
    expect(lipBulge(-0.85)).toBeGreaterThan(0.3);
    expect(lipBulge(0.98) / 0.02).toBeLessThan(3);
  });

  it("slides the corners with a Gaussian falloff: 1 at the corners, 0 at the centre column", () => {
    expect(w.wide[13]).toBeCloseTo(0, 2);
    expect(w.wide[61]).toBeGreaterThan(0.9);
    expect(w.wide[61]).toBeGreaterThan(w.wide[234] ?? 1);
  });

  it("lifts the upper lip most at its centre, not at the corners, the lower lip or the nose", () => {
    expect(w.lipLift[13]).toBeGreaterThan(0.85);
    expect(w.lipLift[13]).toBeGreaterThan(w.lipLift[81] ?? 1);
    [78, 308, DUP_14, 152, 1].forEach((i) => expect(w.lipLift[i]).toBe(0));
    expect(w.lipLift[0]).toBeLessThan(w.lipLift[13] ?? 0);
  });

  it("keeps the split originals with the upper lip", () => {
    expect(w.jaw[14]).toBe(0);
  });

  it("widens around the mouth corners", () => {
    expect(w.wide[61]).toBeGreaterThan(0.9);
    expect(w.wide[291]).toBeGreaterThan(0.9);
    expect(w.wide[1]).toBe(0);
    expect(w.smile[61]).toBeGreaterThan(0.9);
    expect(w.smile[10]).toBe(0);
  });

  it("holds the face outline and the head ring still while the mouth widens or rounds", () => {
    FACE_OVAL.forEach((i) => expect([w.wide[i], w.round[i]]).toEqual([0, 0]));
    expect(w.wide.subarray(RING1).every((v) => v === 0)).toBe(true);
    expect(w.round.subarray(RING1).every((v) => v === 0)).toBe(true);
  });

  it("rounds most at the mouth centre", () => {
    expect(w.round[13]).toBeGreaterThan(0.9);
    expect(w.round[61]).toBeLessThan(w.round[13] ?? 0);
    expect(w.round[10]).toBe(0);
  });

  it("moves upper lids and a softer ring above them", () => {
    expect(w.lidUpperR[159]).toBe(1);
    expect(w.lidUpperR[145]).toBe(0);
    expect(w.lidUpperR[33]).toBe(0);
    expect(w.lidUpperL[386]).toBe(1);
    expect(w.lidUpperL[374]).toBe(0);
    expect(w.lidUpperL[159]).toBe(0);
    const soft = [...w.lidUpperR.keys()].filter((i) => w.lidUpperR[i] === SOFT_LID);
    expect(soft.length).toBeGreaterThan(0);
    soft.forEach((i) => expect(rig.positions[i * 2 + 1]).toBeLessThan(rig.positions[(RIGHT_EYE.inner) * 2 + 1] ?? 0));
    expect(w.lidUpperR[468]).toBeGreaterThan(0.4);
    expect(w.lidUpperR[468]).toBeLessThan(0.6);
  });

  it.each([
    ["right", RIGHT_EYE, "lidUpperR"],
    ["left", LEFT_EYE, "lidUpperL"],
  ] as const)("closes the %s eye fan flat without flips", (_name, eye, key) => {
    const contour = new Set([eye.outer, eye.inner, ...eye.upper, ...eye.lower, ...eye.iris]);
    const fan = triangles(rig).filter((t) => t.every((i) => contour.has(i)));
    const moved = moveDown(rig, w[key], lidTravel(rig, eye));
    const restArea = fan.reduce((s, t) => s + Math.abs(signedArea(rig.positions, t)), 0);
    const closedArea = fan.reduce((s, t) => s + Math.abs(signedArea(moved, t)), 0);
    expect(closedArea).toBeLessThan(0.05 * restArea);
    expect(flipped(rig, moved, triangles(rig))).toEqual([]);
  });

  it("has no iris channel (gaze moves the iris through the eye overlay pass)", () => {
    expect(Object.keys(w).sort()).toEqual(["brow", "head", "jaw", "lidUpperL", "lidUpperR", "lipLift", "round", "smile", "wide"]);
  });

  it("lifts the brows with a falloff", () => {
    [...RIGHT_BROW, ...LEFT_BROW].forEach((i) => expect(w.brow[i]).toBe(1));
    expect(w.brow[152]).toBe(0);
    expect(w.brow[159]).toBeGreaterThan(0);
    expect(w.brow[159]).toBeLessThan(1);
  });

  it("weights the head 1 on the face and the head ring and 0 on the outer ring and the canvas border", () => {
    for (let i = 0; i < rig.vertexCount; i += 1) expect(w.head[i]).toBe(i < RING2 ? 1 : 0);
  });

  it("keeps every channel in 0..1, expressions at most half on the head ring and zero on the outer ring and the border", () => {
    Object.entries(w).forEach(([name, channel]: [string, Float32Array]) => {
      expect(channel.length).toBe(rig.vertexCount);
      channel.forEach((v) => expect(v).toBeGreaterThanOrEqual(0));
      channel.forEach((v) => expect(v).toBeLessThanOrEqual(1));
      if (name === "head") return;
      expect(channel.subarray(RING1, RING2).every((v) => v <= 0.5)).toBe(true);
      expect(channel.subarray(RING2).every((v) => v === 0)).toBe(true);
    });
  });

  it("is reproducible from positions and landmarks", () => {
    const landmarksPx = rig.positions.slice(0, 478 * 2);
    const again = computeWeights(rig.positions, { innerLower: rig.innerLower, vertexCount: rig.vertexCount, ringStart: RING1, ringLength: RING_LENGTH }, landmarksPx);
    expect(again.jaw).toEqual(w.jaw);
    expect(again.brow).toEqual(w.brow);
  });
});
