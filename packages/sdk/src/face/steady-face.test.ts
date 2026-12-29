import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeLandmarks } from "../core/landmarks-codec";
import { flippedTriangles, signedArea, triangleList, type Tri } from "../testing/geometry";
import { deformRig } from "./deform";
import { CHIN, FACE_OVAL, FOREHEAD, LIPS_INNER_LOWER, LIPS_INNER_UPPER } from "./indices";
import { NEUTRAL_PARAMS, type FaceParams } from "./params";
import { buildRig, type Rig } from "./rig";
import { VISEME_TARGETS } from "../visemes/targets";

const CATALOG = resolve(import.meta.dirname, "../../../avatars/realistic");
const SIZE = 640;
const SUBPIXEL_AREA = 0.5;
const LOWER_LIP_INNER = 478 + 4;
const LOWER_LIP_OUTER = 17;
const [JAW_RIGHT, JAW_LEFT, EDGE_RIGHT, EDGE_LEFT] = [172, 397, 234, 454];
/** Nose tip, base, nostril rims and wings. */
const NOSE = [1, 2, 4, 5, 19, 20, 48, 60, 64, 94, 97, 98, 129, 219, 250, 278, 290, 294, 326, 327, 358, 439];
const SPEECH: readonly (readonly [string, Partial<FaceParams>])[] = [
  ["a speech peak", { jawOpen: 0.55 }],
  ["the loudest stressed syllable", { jawOpen: 0.91 }],
  ["ih", { jawOpen: 0.3, mouthWide: 0.8 }],
  ["E", { jawOpen: 0.4, mouthWide: 0.7 }],
  ["oh", { jawOpen: 0.45, mouthRound: 0.8 }],
  ["ou", { jawOpen: 0.3, mouthRound: 1 }],
];

const rigs: readonly (readonly [string, Rig])[] = readdirSync(CATALOG, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => {
    const { landmarks } = JSON.parse(readFileSync(resolve(CATALOG, name, "avatar.json"), "utf8")) as { landmarks: string };
    return [name, buildRig(decodeLandmarks(landmarks), SIZE)];
  });

const x = (p: Float32Array, i: number): number => p[i * 2] ?? NaN;
const y = (p: Float32Array, i: number): number => p[i * 2 + 1] ?? NaN;
const gap = (p: Float32Array, a: number, b: number): number => Math.hypot(x(p, a) - x(p, b), y(p, a) - y(p, b));
const pose = (rig: Rig, p: Partial<FaceParams>): Float32Array =>
  deformRig(rig, { ...NEUTRAL_PARAMS, ...p }, new Float32Array(rig.vertexCount * 2));
/** Names of the avatars whose measure is over the limit, with the value, so a failure says which face and by how much. */
const over = (limit: number, measure: (rig: Rig) => number): readonly string[] =>
  rigs.map(([name, rig]) => [name, measure(rig)] as const).filter(([, v]) => !(v <= limit)).map(([name, v]) => `${name} ${v.toFixed(4)}`);

describe("built-in avatars keep their face shape while speaking", () => {
  it("covers the whole catalog", () => {
    expect(rigs.length).toBe(77);
  });

  it.each(SPEECH)("on %s, holds the face length within 1.5%%", (_label, p) => {
    expect(over(0.015, (rig) => Math.abs(gap(pose(rig, p), CHIN, FOREHEAD) / gap(rig.positions, CHIN, FOREHEAD) - 1))).toEqual([]);
  });

  it.each(SPEECH)("on %s, holds the jaw width within 1%%", (_label, p) => {
    expect(over(0.01, (rig) => Math.abs(gap(pose(rig, p), JAW_RIGHT, JAW_LEFT) / gap(rig.positions, JAW_RIGHT, JAW_LEFT) - 1))).toEqual([]);
  });

  it.each(SPEECH)("on %s, moves no point of the face outline by over 2%% of the face width", (_label, p) => {
    const travel = (rig: Rig): number => {
      const out = pose(rig, p);
      return Math.max(...FACE_OVAL.map((i) => Math.hypot(x(out, i) - x(rig.positions, i), y(out, i) - y(rig.positions, i))));
    };
    expect(over(0.02, (rig) => travel(rig) / gap(rig.positions, EDGE_RIGHT, EDGE_LEFT))).toEqual([]);
  });

  it.each(SPEECH)("on %s, keeps the nose and nostrils still", (_label, p) => {
    const travel = (rig: Rig): number => {
      const out = pose(rig, p);
      return Math.max(...NOSE.map((i) => Math.hypot(x(out, i) - x(rig.positions, i), y(out, i) - y(rig.positions, i))));
    };
    expect(over(0.002, (rig) => travel(rig) / gap(rig.positions, EDGE_RIGHT, EDGE_LEFT))).toEqual([]);
  });

  it.each(Object.entries(VISEME_TARGETS))("never widens the mouth by over 15%% on viseme %s", (_id, { mouthWide, mouthRound }) => {
    expect(over(0.15, (rig) => gap(pose(rig, { mouthWide, mouthRound }), 61, 291) / rig.mouthWidth - 1)).toEqual([]);
  });

  it("still spreads the mouth readably on ih", () => {
    expect(over(-0.08, (rig) => 1 - gap(pose(rig, { mouthWide: VISEME_TARGETS.ih.mouthWide }), 61, 291) / rig.mouthWidth)).toEqual([]);
  });

  it("drops the lower lip as one piece instead of squeezing it", () => {
    const lip = (p: Float32Array): number => gap(p, LOWER_LIP_INNER, LOWER_LIP_OUTER);
    expect(over(0.03, (rig) => Math.abs(lip(pose(rig, { jawOpen: 0.91 })) / lip(rig.positions) - 1))).toEqual([]);
  });

  it("still opens the mouth fully: the lip gap at jawOpen 1 is at least 0.33 mouth widths", () => {
    expect(over(-0.33, (rig) => -gap(pose(rig, { jawOpen: 1 }), 13, LOWER_LIP_INNER) / rig.mouthWidth)).toEqual([]);
  });

  it.each(SPEECH)("on %s, folds no triangle that lies flat at rest, except in the lip gap", (_label, p) => {
    const upper = new Set(LIPS_INNER_UPPER.slice(1, -1));
    const originals = new Set(LIPS_INNER_LOWER.slice(1, -1));
    const isGap = (t: Tri): boolean => t.some((i) => upper.has(i)) && t.some((i) => originals.has(i));
    // A few portraits have sliver triangles at the mouth corners already turned over at rest; opening the mouth turns them back.
    const skin = (rig: Rig): readonly Tri[] => triangleList(rig.indices).filter((t) => !isGap(t) && signedArea(rig.positions, t) < 0);
    expect(over(0, (rig) => flippedTriangles(rig.positions, pose(rig, p), skin(rig), SUBPIXEL_AREA).length)).toEqual([]);
  });
});
