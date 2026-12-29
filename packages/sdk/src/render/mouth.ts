import type { Rig } from "../face/rig.js";
import type { FaceParams } from "../face/params.js";
import { JAW_DROP } from "../face/deform.js";
import { CHIN } from "../face/indices.js";
import type { MouthInterior, MouthRim, Rgb, SoftShape } from "./types.js";

const VISIBLE_JAW = 0.004;
/** Inner-lip gap, as a share of mouth width, below which the opening is a dark slit: no teeth, no tongue. */
export const SLIT_GAP = 0.03;
/** Upper teeth are fully shown once the gap reaches 15% of the half mouth width. */
const UPPER_TEETH_FULL_GAP = 0.075;
const TONGUE_GAP = [0.1, 0.22] as const;
const LOWER_TEETH_GAP = [0.2, 0.34] as const;
const VEIL = 0.75;
const VEIL_GAP = [0.05, 0.2] as const;
/** The veil moves in tenths so the tongue colours (and the canvas2d gradient cache) change only a few times per opening. */
const VEIL_STEPS = 10;

const CAVITY_SAT_CAP = 0.45;
const CAVITY_LIGHTNESS = 0.08;
const TONGUE_TARGET_HUE = 355;
const TONGUE_HUE_SHIFT = 0.7;
const TONGUE_SAT = 0.36;
const TONGUE_LIGHTNESS = 0.44;
const TONGUE_EDGE_LIGHTNESS = 0.3;
const TONGUE_ALPHA = 0.9;
const TONGUE_HALF_WIDTH = 0.34;
/** Tongue radius and centre lift as shares of the lip gap: its top sits half way up the opening, behind the lower teeth. */
const TONGUE_HEIGHT = 0.42;
const TONGUE_LIFT = 0.12;
const TONGUE_RAISE = 0.3;
const TONGUE_CORE = 0.7;

/** Teeth take the sampled eye-white, pushed to a warm low-saturation ivory, never pure white. */
const TEETH_FALLBACK = "#c9c1b6";
const TEETH_HUE = 34;
const TEETH_SAT = 0.22;
const TEETH_LIGHTNESS = [0.76, 0.86] as const;
const TEETH_EDGE_DARKEN = 0.16;
const LOWER_TEETH_DARKEN = 0.14;

const UPPER_TEETH_HALF_WIDTH = 0.4;
const UPPER_TEETH_SHOW = 0.15;
const UPPER_TEETH_GAP_SHARE = 0.5;
const UPPER_TEETH_CORE = 0.6;
/** Share of the shown height the ellipse centre sits below the lip line; the gum-side rest tucks under the upper lip. */
const UPPER_TEETH_DROP = 0.3;

const LOWER_TEETH_HALF_WIDTH = 0.26;
const LOWER_TEETH_SHOW = 0.03;
const LOWER_TEETH_GAP_SHARE = 0.18;
/** The jaw bone, with the teeth on it, drops this share of the lower-lip travel; the chin skin shows much less of it. */
const LOWER_TEETH_JAW = 0.75;
const LOWER_TEETH_ALPHA = 0.7;
const LOWER_TEETH_CORE = 0.5;

const SHADOW_SHADE = 0.3;
const SHADOW_HALF_WIDTH = 0.62;
const SHADOW_DEPTH = 0.012;
const SHADOW_GAP_SHARE = 0.4;
const SHADOW_ALPHA = 0.22;
const SHADOW_CORE = 0.2;

const RIM_LIGHTNESS = 0.18;
const RIM_ALPHA = 0.25;
const RIM_WIDTH = 0.05;

type Hsl = readonly [number, number, number];

interface MouthFrame {
  readonly ux: number;
  readonly uy: number;
  readonly dx: number;
  readonly dy: number;
  readonly angle: number;
  readonly width: number;
  readonly gap: number;
}

interface Palette {
  readonly hue: number;
  readonly cavity: Rgb;
  readonly teeth: Hsl;
}

function hexToHsl(hex: string): Hsl {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const sector = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [sector * 60, s, l];
}

function hslToRgb([h, s, l]: Hsl): Rgb {
  const a = s * Math.min(l, 1 - l);
  const channel = (offset: number): number => {
    const k = (offset + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return Object.freeze([channel(0), channel(8), channel(4)] as const);
}

function shiftHue(hue: number): number {
  const delta = ((TONGUE_TARGET_HUE - hue + 540) % 360) - 180;
  return (hue + TONGUE_HUE_SHIFT * delta + 360) % 360;
}

const ramp = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const shade = (rgb: Rgb, k: number): Rgb => Object.freeze([rgb[0] * k, rgb[1] * k, rgb[2] * k] as const);
const mixRgb = (a: Rgb, b: Rgb, k: number): Rgb =>
  Object.freeze([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] as const);

function buildLoop(verts: Float32Array, upper: readonly number[], lower: readonly number[]): Float32Array {
  const ids = [...upper, ...[...lower].reverse()];
  const loop = new Float32Array(ids.length * 2);
  ids.forEach((id, k) => {
    loop[k * 2] = verts[id * 2] ?? 0;
    loop[k * 2 + 1] = verts[id * 2 + 1] ?? 0;
  });
  return loop;
}

function mouthFrame(rig: Rig, verts: Float32Array): MouthFrame {
  const mid = Math.floor(rig.innerUpper.length / 2);
  const [top, bottom] = [rig.innerUpper[mid] ?? 0, rig.innerLower[mid] ?? 0];
  const [left, right] = [rig.innerUpper[0] ?? 0, rig.innerUpper[rig.innerUpper.length - 1] ?? 0];
  const vx = (verts[right * 2] ?? 0) - (verts[left * 2] ?? 0);
  const vy = (verts[right * 2 + 1] ?? 0) - (verts[left * 2 + 1] ?? 0);
  const [ux, uy] = [verts[top * 2] ?? 0, verts[top * 2 + 1] ?? 0];
  const [dx, dy] = [verts[bottom * 2] ?? 0, verts[bottom * 2 + 1] ?? 0];
  return { ux, uy, dx, dy, angle: Math.atan2(vy, vx), width: Math.hypot(vx, vy), gap: Math.max(0, dy - uy) };
}

function palette(colors: { readonly lip: string; readonly eye?: string }): Palette {
  const [hue, sat] = hexToHsl(colors.lip);
  const [, , eyeL] = hexToHsl(colors.eye ?? TEETH_FALLBACK);
  const teethL = Math.min(TEETH_LIGHTNESS[1], Math.max(TEETH_LIGHTNESS[0], eyeL));
  return { hue, cavity: hslToRgb([hue, Math.min(sat, CAVITY_SAT_CAP), CAVITY_LIGHTNESS]), teeth: [TEETH_HUE, TEETH_SAT, teethL] };
}

function soft(cx: number, cy: number, rx: number, ry: number, f: MouthFrame, look: Omit<SoftShape, "cx" | "cy" | "rx" | "ry" | "angle">): SoftShape {
  return Object.freeze({ cx, cy, rx, ry, angle: f.angle, ...look });
}

/** Brightest at the incisors just under the lip line, darker toward the corners and up into the gums (hidden by the lip). */
function upperTeeth(f: MouthFrame, mouthWidth: number, [h, s, l]: Hsl): SoftShape | null {
  const alpha = ramp(SLIT_GAP * mouthWidth, UPPER_TEETH_FULL_GAP * mouthWidth, f.gap);
  if (alpha <= 0) return null;
  const shown = Math.min(UPPER_TEETH_SHOW * mouthWidth, UPPER_TEETH_GAP_SHARE * f.gap);
  const drop = UPPER_TEETH_DROP * shown;
  const look = { inner: hslToRgb([h, s, l]), outer: hslToRgb([h, s, l - TEETH_EDGE_DARKEN]), core: UPPER_TEETH_CORE, alpha };
  return soft(f.ux - drop * Math.sin(f.angle), f.uy + drop * Math.cos(f.angle), UPPER_TEETH_HALF_WIDTH * f.width, shown - drop, f, look);
}

/** The lower-teeth edge rides the jaw bone: the rest lower-lip centre, moved with the chin and on down by the jaw drop the chin skin does not show. */
function lowerTeeth(rig: Rig, verts: Float32Array, f: MouthFrame, jawOpen: number, [h, s, l]: Hsl): SoftShape | null {
  const mouthWidth = rig.mouthWidth;
  const alpha = LOWER_TEETH_ALPHA * ramp(LOWER_TEETH_GAP[0] * mouthWidth, LOWER_TEETH_GAP[1] * mouthWidth, f.gap);
  if (alpha <= 0) return null;
  const lip = rig.innerLower[Math.floor(rig.innerLower.length / 2)] ?? 0;
  const shown = Math.min(LOWER_TEETH_SHOW * mouthWidth, LOWER_TEETH_GAP_SHARE * f.gap);
  const bone = (LOWER_TEETH_JAW - (rig.weights.jaw[CHIN] ?? 0)) * JAW_DROP * mouthWidth * jawOpen;
  const edgeY = (rig.positions[lip * 2 + 1] ?? 0) + bone + (verts[CHIN * 2 + 1] ?? 0) - (rig.positions[CHIN * 2 + 1] ?? 0) - shown;
  const edgeX = (rig.positions[lip * 2] ?? 0) + (verts[CHIN * 2] ?? 0) - (rig.positions[CHIN * 2] ?? 0);
  const ry = Math.max(shown, (f.dy + shown - edgeY) / 2);
  const inner = hslToRgb([h, s, l - LOWER_TEETH_DARKEN]);
  const outer = hslToRgb([h, s, l - LOWER_TEETH_DARKEN - TEETH_EDGE_DARKEN]);
  return soft(edgeX, edgeY + ry, LOWER_TEETH_HALF_WIDTH * f.width, ry, f, { inner, outer, core: LOWER_TEETH_CORE, alpha });
}

/** A dark veil pulls the tongue toward the cavity colour while the mouth is barely open. */
function tongue(f: MouthFrame, mouthWidth: number, p: FaceParams, pal: Palette): SoftShape {
  const ry = TONGUE_HEIGHT * f.gap;
  const cy = f.dy - (TONGUE_LIFT + TONGUE_RAISE * p.tongueUp) * f.gap;
  const hue = shiftHue(pal.hue);
  const open = ramp(VEIL_GAP[0] * mouthWidth, VEIL_GAP[1] * mouthWidth, f.gap);
  const veil = VEIL * (1 - Math.round(open * VEIL_STEPS) / VEIL_STEPS);
  const look = {
    inner: mixRgb(hslToRgb([hue, TONGUE_SAT, TONGUE_LIGHTNESS]), pal.cavity, veil),
    outer: mixRgb(hslToRgb([hue, TONGUE_SAT, TONGUE_EDGE_LIGHTNESS]), pal.cavity, veil),
    core: TONGUE_CORE,
    alpha: TONGUE_ALPHA * ramp(TONGUE_GAP[0] * mouthWidth, TONGUE_GAP[1] * mouthWidth, f.gap),
  };
  return soft(f.dx, cy, TONGUE_HALF_WIDTH * f.width, ry, f, look);
}

function lipShadow(f: MouthFrame, mouthWidth: number, cavity: Rgb): SoftShape {
  const ry = Math.min(SHADOW_DEPTH * mouthWidth, SHADOW_GAP_SHARE * f.gap);
  const dark = shade(cavity, SHADOW_SHADE);
  return soft(f.ux, f.uy, SHADOW_HALF_WIDTH * f.width, ry, f, { inner: dark, outer: dark, core: SHADOW_CORE, alpha: SHADOW_ALPHA });
}

/** Soft rim stroked along the inner-lip loop; width is 10% of the half mouth width, fading in with the slit. */
function rim(f: MouthFrame, mouthWidth: number, hue: number): MouthRim {
  const alpha = RIM_ALPHA * ramp(0, SLIT_GAP * mouthWidth, f.gap);
  return Object.freeze({ rgb: hslToRgb([hue, CAVITY_SAT_CAP, RIM_LIGHTNESS]), alpha, width: RIM_WIDTH * mouthWidth });
}

export function buildMouthInterior(
  rig: Rig,
  verts: Float32Array,
  p: FaceParams,
  colors: { readonly lip: string; readonly eye?: string },
  teethVisible: boolean,
): MouthInterior {
  const pal = palette(colors);
  const f = mouthFrame(rig, verts);
  return Object.freeze({
    visible: p.jawOpen > VISIBLE_JAW,
    loop: buildLoop(verts, rig.innerUpper, rig.innerLower),
    cavity: pal.cavity,
    tongue: tongue(f, rig.mouthWidth, p, pal),
    lowerTeeth: teethVisible ? null : lowerTeeth(rig, verts, f, p.jawOpen, pal.teeth),
    upperTeeth: teethVisible ? null : upperTeeth(f, rig.mouthWidth, pal.teeth),
    lipShadow: lipShadow(f, rig.mouthWidth, pal.cavity),
    rim: rim(f, rig.mouthWidth, pal.hue),
  });
}
