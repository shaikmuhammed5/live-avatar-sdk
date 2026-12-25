import { describe, expect, it } from "vitest";
import { parseManifest } from "./bundle";
import { LANDMARK_FLOATS, encodeLandmarks } from "./landmarks-codec";

function validManifest(): Record<string, unknown> {
  return {
    format: "live-avatar",
    version: 1,
    name: "Test",
    image: "portrait.png",
    size: 640,
    style: "photo",
    landmarks: encodeLandmarks(new Float32Array(LANDMARK_FLOATS).fill(0.5)),
    colors: { lip: "#aa3355", eye: "#112233" },
    teethVisible: true,
    createdWith: "test",
  };
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe("parseManifest", () => {
  it("returns a frozen object equal to the input", () => {
    const input = validManifest();
    const out = parseManifest(input);
    expect(out).toEqual(input);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.colors)).toBe(true);
  });

  it("does not mutate or alias the input", () => {
    const input = validManifest();
    const out = parseManifest(input);
    expect(out).not.toBe(input);
    expect(out.colors).not.toBe(input.colors);
    expect(Object.isFrozen(input)).toBe(false);
  });

  it("accepts an omitted createdWith", () => {
    const { createdWith: _omit, ...rest } = validManifest();
    const out = parseManifest(rest);
    expect(out.style).toBe("photo");
    expect(out.createdWith).toBeUndefined();
  });

  it("throws INVALID_MANIFEST for the removed vector style", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), style: "vector" }))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for non-object input", () => {
    expect(codeOf(() => parseManifest(null))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest("x"))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest([]))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST when format is not live-avatar", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), format: "other" }))).toBe(
      "INVALID_MANIFEST",
    );
  });

  it("throws UNSUPPORTED_VERSION for version 2", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), version: 2 }))).toBe(
      "UNSUPPORTED_VERSION",
    );
  });

  it("throws INVALID_MANIFEST (not UNSUPPORTED_VERSION) for a missing or non-numeric version", () => {
    const { version: _omit, ...rest } = validManifest();
    expect(codeOf(() => parseManifest(rest))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest({ ...validManifest(), version: "1" }))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest({ ...validManifest(), version: Number.NaN }))).toBe("INVALID_MANIFEST");
  });

  it("caps size at 2048", () => {
    expect(parseManifest({ ...validManifest(), size: 2048 }).size).toBe(2048);
    expect(codeOf(() => parseManifest({ ...validManifest(), size: 2049 }))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for non-hex colors.lip", () => {
    const bad = { ...validManifest(), colors: { lip: "red", eye: "#112233" } };
    expect(codeOf(() => parseManifest(bad))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for 3-digit or uppercase-invalid hex colors", () => {
    const short = { ...validManifest(), colors: { lip: "#abc", eye: "#112233" } };
    const badEye = { ...validManifest(), colors: { lip: "#aabbcc", eye: "#11223g" } };
    expect(codeOf(() => parseManifest(short))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest(badEye))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for landmarks of the wrong length", () => {
    const bad = { ...validManifest(), landmarks: encodeLandmarks(new Float32Array(10)) };
    expect(codeOf(() => parseManifest(bad))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for non-base64 landmarks", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), landmarks: "***" }))).toBe(
      "INVALID_MANIFEST",
    );
  });

  it("throws INVALID_MANIFEST for a missing or empty name", () => {
    const { name: _omit, ...rest } = validManifest();
    expect(codeOf(() => parseManifest(rest))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest({ ...validManifest(), name: "" }))).toBe("INVALID_MANIFEST");
  });

  it("throws INVALID_MANIFEST for a bad size", () => {
    for (const size of [0, -1, 640.5, "640", Number.NaN]) {
      expect(codeOf(() => parseManifest({ ...validManifest(), size }))).toBe("INVALID_MANIFEST");
    }
  });

  it("throws INVALID_MANIFEST for a bad style, image, or teethVisible", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), style: "cartoon" }))).toBe(
      "INVALID_MANIFEST",
    );
    expect(codeOf(() => parseManifest({ ...validManifest(), image: "" }))).toBe("INVALID_MANIFEST");
    expect(codeOf(() => parseManifest({ ...validManifest(), teethVisible: "yes" }))).toBe(
      "INVALID_MANIFEST",
    );
  });

  it("throws INVALID_MANIFEST for a non-string createdWith", () => {
    expect(codeOf(() => parseManifest({ ...validManifest(), createdWith: 3 }))).toBe(
      "INVALID_MANIFEST",
    );
  });
});
