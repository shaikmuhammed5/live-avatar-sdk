import { describe, expect, it } from "vitest";
import { CANONICAL_UVS, CANONICAL_VERTICES, FACE_TRIANGLES, FACE_TRIANGLE_COUNT } from "./topology-data";
import {
  CHIN,
  FACE_OVAL,
  FOREHEAD,
  LEFT_EYE,
  LEFT_BROW,
  LIPS_INNER_LOWER,
  LIPS_INNER_UPPER,
  LIPS_OUTER_LOWER,
  LIPS_OUTER_UPPER,
  LIP_COLOR_PAIRS,
  MOUTH_CORNERS,
  NOSE_TIP,
  RIGHT_BROW,
  RIGHT_EYE,
} from "./indices";

const MESH_VERTICES = 468;
const ALL_LANDMARKS = 478;

describe("topology data", () => {
  it("holds three indices per triangle", () => {
    expect(FACE_TRIANGLE_COUNT).toBeGreaterThan(0);
    expect(FACE_TRIANGLES.length).toBe(FACE_TRIANGLE_COUNT * 3);
  });

  it("references only mesh vertices", () => {
    expect(Math.max(...FACE_TRIANGLES)).toBeLessThan(MESH_VERTICES);
  });

  it("has a position and uv for each mesh vertex", () => {
    expect(CANONICAL_VERTICES.length).toBe(MESH_VERTICES * 3);
    expect(CANONICAL_UVS.length).toBe(MESH_VERTICES * 2);
    expect(Math.min(...CANONICAL_UVS)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...CANONICAL_UVS)).toBeLessThanOrEqual(1);
  });
});

describe("landmark indices", () => {
  const lists: Record<string, readonly number[]> = {
    innerUpper: LIPS_INNER_UPPER,
    innerLower: LIPS_INNER_LOWER,
    outerUpper: LIPS_OUTER_UPPER,
    outerLower: LIPS_OUTER_LOWER,
    oval: FACE_OVAL,
    rightUpper: RIGHT_EYE.upper,
    rightLower: RIGHT_EYE.lower,
    rightIris: RIGHT_EYE.iris,
    leftUpper: LEFT_EYE.upper,
    leftLower: LEFT_EYE.lower,
    leftIris: LEFT_EYE.iris,
    rightBrow: RIGHT_BROW,
    leftBrow: LEFT_BROW,
    corners: MOUTH_CORNERS,
    colorPairs: LIP_COLOR_PAIRS.flat(),
  };

  it.each(Object.entries(lists))("keeps %s inside the 478 landmarks", (_name, list) => {
    expect(list.every((i) => Number.isInteger(i) && i >= 0 && i < ALL_LANDMARKS)).toBe(true);
  });

  it("has no duplicate in the face oval", () => {
    expect(new Set(FACE_OVAL).size).toBe(FACE_OVAL.length);
  });

  it("puts iris indices at 468-477", () => {
    expect([...RIGHT_EYE.iris, ...LEFT_EYE.iris]).toEqual([468, 469, 470, 471, 472, 473, 474, 475, 476, 477]);
  });

  it("names single landmarks", () => {
    expect([NOSE_TIP, CHIN, FOREHEAD]).toEqual([1, 152, 10]);
  });
});
