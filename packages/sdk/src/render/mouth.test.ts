import { describe, expect, it } from "vitest";
import { buildRig } from "../face/rig";
import { JAW_DROP, deformRig } from "../face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "../face/params";
import { fixtureLandmarks } from "../testing/fixture";
import { SLIT_GAP, buildMouthInterior } from "./mouth";

const SIZE = 640;
const LIP = "#b5655e";
const MID = 5;
const UPPER_FULL_GAP = 0.09;

function rgbToHsl([r, g, b]: readonly [number, number, number]): readonly [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

describe("buildMouthInterior", () => {
  const rig = buildRig(fixtureLandmarks(), SIZE);
  const verts = (p: Partial<FaceParams>): Float32Array =>
    deformRig(rig, { ...NEUTRAL_PARAMS, ...p }, new Float32Array(rig.vertexCount * 2));
  const build = (p: Partial<FaceParams>, teethVisible = false) =>
    buildMouthInterior(rig, verts(p), { ...NEUTRAL_PARAMS, ...p }, { lip: LIP }, teethVisible);
  const y = (a: Float32Array, i: number): number => a[i * 2 + 1] ?? NaN;
  const x = (a: Float32Array, i: number): number => a[i * 2] ?? NaN;

  it("is invisible at jawOpen 0.003 and visible above 0.004", () => {
    expect(build({ jawOpen: 0.003 }).visible).toBe(false);
    expect(build({ jawOpen: 0.01 }).visible).toBe(true);
  });

  it("builds a loop of 2 x 11 points: upper left to right, lower right to left", () => {
    const v = verts({ jawOpen: 0.5 });
    const { loop } = build({ jawOpen: 0.5 });
    expect(loop.length).toBe(2 * 11 * 2);
    rig.innerUpper.forEach((id, k) => {
      expect(loop[k * 2]).toBe(x(v, id));
      expect(loop[k * 2 + 1]).toBe(y(v, id));
    });
    [...rig.innerLower].reverse().forEach((id, k) => {
      expect(loop[(11 + k) * 2]).toBe(x(v, id));
      expect(loop[(11 + k) * 2 + 1]).toBe(y(v, id));
    });
  });

  const lum = ([r, g, b]: readonly [number, number, number]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const gapOf = (v: Float32Array): number => y(v, rig.innerLower[MID] ?? 0) - y(v, rig.innerUpper[MID] ?? 0);

  it("returns null teeth when teethVisible and soft teeth layers otherwise", () => {
    const hidden = build({ jawOpen: 0.5 }, true);
    expect(hidden.upperTeeth).toBeNull();
    expect(hidden.lowerTeeth).toBeNull();
    const shown = build({ jawOpen: 1 }, false);
    expect(shown.upperTeeth?.alpha).toBeGreaterThan(0);
    expect(shown.lowerTeeth?.alpha).toBeGreaterThan(0);
  });

  it("hides teeth and tongue below the slit threshold and shows the upper teeth above it", () => {
    expect(SLIT_GAP).toBe(0.03);
    const slit = SLIT_GAP * rig.mouthWidth;
    const cases = Array.from({ length: 21 }, (_, k) => ({ jawOpen: 0.3, lipPress: k / 20 }));
    const below = cases.filter((p) => gapOf(verts(p)) < slit);
    const above = cases.filter((p) => gapOf(verts(p)) > 2 * slit);
    expect(below.length).toBeGreaterThan(2);
    expect(above.length).toBeGreaterThan(2);
    below.forEach((p) => {
      const m = build(p);
      expect(m.upperTeeth === null || m.upperTeeth.alpha === 0).toBe(true);
      expect(m.lowerTeeth === null || m.lowerTeeth.alpha === 0).toBe(true);
      expect(m.tongue.alpha).toBe(0);
    });
    above.forEach((p) => expect(build(p).upperTeeth?.alpha ?? 0).toBeGreaterThan(0));
  });

  it("tucks the upper teeth under the upper lip: bright incisors just below the lip line, the gum side hidden above it", () => {
    [0.5, 0.8, 1].forEach((jawOpen) => {
      const v = verts({ jawOpen });
      const teeth = build({ jawOpen }).upperTeeth;
      const lipLine = y(v, rig.innerUpper[MID] ?? 0);
      const [left, right] = [rig.innerUpper[0] ?? 0, rig.innerUpper[10] ?? 0];
      const innerWidth = Math.hypot(x(v, right) - x(v, left), y(v, right) - y(v, left));
      expect(teeth?.cx).toBeCloseTo(x(v, rig.innerUpper[MID] ?? 0), 3);
      expect(teeth?.cy ?? 0).toBeGreaterThan(lipLine);
      expect((teeth?.cy ?? 0) - (teeth?.ry ?? 0)).toBeLessThan(lipLine);
      expect((teeth?.cy ?? 0) + (teeth?.ry ?? 0)).toBeLessThanOrEqual(lipLine + 0.5 * gapOf(v) + 1e-6);
      expect(teeth?.rx ?? 1).toBeLessThan(0.45 * innerWidth);
      expect(teeth?.core ?? 1).toBeLessThan(1);
      expect(teeth?.alpha).toBe(1);
    });
  });

  it("keeps the lower teeth hidden at medium opens and thin, darker but readable at large ones", () => {
    const medium = { jawOpen: 0.3, lipPress: 0.4 };
    expect(gapOf(verts(medium)) / rig.mouthWidth).toBeGreaterThan(UPPER_FULL_GAP);
    expect(gapOf(verts(medium)) / rig.mouthWidth).toBeLessThan(0.2);
    expect(build(medium).upperTeeth?.alpha).toBe(1);
    expect(build(medium).lowerTeeth).toBeNull();
    const { upperTeeth, lowerTeeth } = build({ jawOpen: 1 });
    expect(lowerTeeth?.ry ?? 1).toBeLessThan(upperTeeth?.ry ?? 0);
    expect(lum(lowerTeeth?.inner ?? [1, 1, 1])).toBeLessThan(lum(upperTeeth?.inner ?? [0, 0, 0]));
    expect(lowerTeeth?.alpha ?? 0).toBeGreaterThanOrEqual(0.6);
    expect(lowerTeeth?.alpha ?? 1).toBeLessThanOrEqual(0.85);
  });

  it("raises the tongue as tongueUp rises", () => {
    const low = build({ jawOpen: 0.6, tongueUp: 0 }).tongue;
    const high = build({ jawOpen: 0.6, tongueUp: 1 }).tongue;
    expect(high.cy).toBeLessThan(low.cy);
    expect(low.rx).toBeGreaterThan(0);
    expect(low.ry).toBeGreaterThan(0);
  });

  it("keeps a muted tongue in the lower mouth, its lit core rising clear of the lower teeth at wide opens", () => {
    [0.8, 1].forEach((jawOpen) => {
      const v = verts({ jawOpen });
      const gap = gapOf(v);
      const { tongue, lowerTeeth } = build({ jawOpen });
      const lipLine = y(v, rig.innerUpper[MID] ?? 0);
      const teethTop = (lowerTeeth?.cy ?? 0) - (lowerTeeth?.ry ?? 0);
      expect(tongue.alpha).toBeGreaterThan(0.5);
      expect(tongue.cy - tongue.ry).toBeGreaterThan(lipLine + 0.4 * gap);
      expect(tongue.cy - tongue.ry).toBeLessThan(teethTop - 0.1 * gap);
      expect(tongue.cy - tongue.core * tongue.ry).toBeLessThan(teethTop);
    });
    const [, s, l] = rgbToHsl(build({ jawOpen: 1 }).tongue.inner);
    expect(s).toBeLessThanOrEqual(0.45);
    expect(l).toBeLessThanOrEqual(0.5);
    expect(build({ jawOpen: 0.15 }).tongue.alpha).toBeLessThan(build({ jawOpen: 1 }).tongue.alpha);
  });

  it("steps the tongue veil so a jaw sweep yields only a few distinct tongue colours (stable gradient cache)", () => {
    const colours = new Set(Array.from({ length: 201 }, (_, k) => build({ jawOpen: k / 200 }).tongue.inner.join(",")));
    expect(colours.size).toBeLessThanOrEqual(11);
  });

  it("derives a cavity colour with the lip hue, capped saturation and 8% lightness", () => {
    const { cavity } = build({ jawOpen: 0.5 });
    const [lipHue, lipSat] = rgbToHsl([0xb5 / 255, 0x65 / 255, 0x5e / 255]);
    const [h, s, l] = rgbToHsl(cavity);
    expect(l).toBeCloseTo(0.08, 2);
    expect(h).toBeCloseTo(lipHue, 0);
    expect(s).toBeCloseTo(Math.min(lipSat, 0.45), 1);
  });

  it("shifts the tongue hue 70% of the way toward 355 degrees", () => {
    const [lipHue] = rgbToHsl([0xb5 / 255, 0x65 / 255, 0x5e / 255]);
    const [h] = rgbToHsl(build({ jawOpen: 0.5 }).tongue.inner);
    const delta = ((355 - lipHue + 540) % 360) - 180;
    expect(h).toBeCloseTo((lipHue + 0.7 * delta + 360) % 360, 0);
  });

  it("shades a soft lip shadow darker than the cavity along the upper lip", () => {
    const v = verts({ jawOpen: 0.5 });
    const { lipShadow, cavity } = build({ jawOpen: 0.5 });
    expect(lipShadow.cy).toBeCloseTo(y(v, rig.innerUpper[MID] ?? 0), 3);
    expect(lum(lipShadow.inner)).toBeLessThan(lum(cavity));
    expect(lipShadow.alpha).toBeGreaterThan(0);
    expect(lipShadow.alpha).toBeLessThan(1);
  });

  it("follows the mouth axis under head tilt", () => {
    const v = verts({ jawOpen: 0.5, headTilt: 0.07 });
    const m = buildMouthInterior(rig, v, { ...NEUTRAL_PARAMS, jawOpen: 0.5, headTilt: 0.07 }, { lip: LIP }, false);
    expect(m.upperTeeth?.angle ?? 0).toBeCloseTo(0.07, 1);
    expect(m.tongue.angle).toBe(m.upperTeeth?.angle);
  });

  it("derives a warm ivory from the eye white, never pure white, darker toward the corners and gums", () => {
    const teethOf = (eye?: string) =>
      buildMouthInterior(rig, verts({ jawOpen: 1 }), { ...NEUTRAL_PARAMS, jawOpen: 1 }, eye ? { lip: LIP, eye } : { lip: LIP }, false).upperTeeth;
    const [h, s, l] = rgbToHsl(teethOf("#f4f4f4")?.inner ?? [0, 0, 0]);
    expect(h).toBeCloseTo(34, 0);
    expect(s).toBeCloseTo(0.22, 2);
    expect(l).toBeCloseTo(0.86, 2);
    expect(rgbToHsl(teethOf("#806050")?.inner ?? [1, 1, 1])[2]).toBeCloseTo(0.76, 2);
    expect(rgbToHsl(teethOf()?.inner ?? [0, 0, 0])[2]).toBeCloseTo(0.76, 2);
    const teeth = teethOf("#f4f4f4");
    expect(lum(teeth?.outer ?? [1, 1, 1])).toBeLessThan(lum(teeth?.inner ?? [0, 0, 0]) - 0.1);
  });

  it("lets the lower-teeth edge ride the jaw bone, 75% of the lower-lip travel, while the band runs down behind the lower lip", () => {
    const v = verts({ jawOpen: 1 });
    const lip = rig.innerLower[MID] ?? 0;
    const boneDrop = 0.75 * JAW_DROP * rig.mouthWidth;
    const { lowerTeeth } = build({ jawOpen: 1 });
    const [top, bottom] = [(lowerTeeth?.cy ?? 0) - (lowerTeeth?.ry ?? 0), (lowerTeeth?.cy ?? 0) + (lowerTeeth?.ry ?? 0)];
    expect(top).toBeLessThan(y(rig.positions, lip) + boneDrop);
    expect(top).toBeGreaterThan(y(rig.positions, lip) + boneDrop - 0.05 * rig.mouthWidth);
    expect(bottom).toBeGreaterThan(y(v, lip));
  });

  it("veils the tongue toward the cavity colour while the mouth is barely open", () => {
    const narrow = { jawOpen: 0.3, lipPress: 0.4 };
    const veiled = build(narrow).tongue.inner;
    const open = build({ jawOpen: 1 }).tongue.inner;
    expect(lum(veiled)).toBeLessThan(lum(open));
  });

  it("strokes a soft dark rim at 25% alpha, 10% of the half mouth width, fading in with the slit", () => {
    const { rim, cavity } = build({ jawOpen: 0.5 });
    expect(rim.alpha).toBeCloseTo(0.25, 5);
    expect(rim.width).toBeCloseTo(0.05 * rig.mouthWidth, 5);
    expect(lum(rim.rgb)).toBeGreaterThan(lum(cavity));
    expect(lum(rim.rgb)).toBeLessThan(0.3);
    expect(build({ jawOpen: 0.3, lipPress: 1 }).rim.alpha).toBeLessThan(0.05);
  });

  it("returns frozen results", () => {
    const m = build({ jawOpen: 0.5 });
    expect(Object.isFrozen(m)).toBe(true);
    expect(Object.isFrozen(m.tongue)).toBe(true);
    expect(Object.isFrozen(m.cavity)).toBe(true);
    expect(Object.isFrozen(m.upperTeeth)).toBe(true);
    expect(Object.isFrozen(m.lipShadow)).toBe(true);
  });
});
