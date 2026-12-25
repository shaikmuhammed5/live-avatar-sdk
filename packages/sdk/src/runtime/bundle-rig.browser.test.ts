import { afterEach, describe, expect, it, vi } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { HEAD_POINTS, headRegion } from "../face/head-region";
import { buildRig } from "../face/rig";
import { CHIN, FOREHEAD } from "../face/indices";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks } from "../testing/fixture";
import { imageAlpha, rigForBundle } from "./bundle-rig";
import { createAvatar, type LiveAvatar } from "./avatar";

const SIZE = 640;
const HEAD_RING = 478 + 9;

const manifest: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Head fixture",
  image: "head.png",
  size: SIZE,
  style: "photo",
  landmarks: encodeLandmarks(fixtureLandmarks()),
  colors: Object.freeze({ lip: "#b04a5a", eye: "#2a1c14" }),
  teethVisible: false,
});

const lm = Float32Array.from(fixtureLandmarks(), (v) => v * SIZE);
const [top, chin] = [[lm[FOREHEAD * 2] ?? 0, lm[FOREHEAD * 2 + 1] ?? 0], [lm[CHIN * 2] ?? 0, lm[CHIN * 2 + 1] ?? 0]] as const;
const height = chin[1] - top[1];
const hairTop = top[1] - 0.4 * height;

/** A cut-out head (tall hair over the face, neck, shoulders) on transparency, or the same on an opaque backdrop. */
async function portrait(opaque: boolean): Promise<ImageBitmap> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  if (opaque) {
    ctx.fillStyle = "#6e7f8f";
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  ctx.fillStyle = "#3b2a20";
  ctx.beginPath();
  ctx.ellipse(top[0], (hairTop + chin[1]) / 2, 0.5 * height, (chin[1] - hairTop) / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c98f6a";
  ctx.fillRect(chin[0] - 0.2 * height, chin[1] - 0.2 * height, 0.4 * height, SIZE);
  ctx.fillRect(0, chin[1] + 0.4 * height, SIZE, SIZE);
  return createImageBitmap(canvas, { premultiplyAlpha: "none" });
}

const fallback = (): Float32Array => buildRig(fixtureLandmarks(), SIZE).positions;
const avatars: LiveAvatar[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  avatars.splice(0).forEach((a) => a.destroy());
  hosts.splice(0).forEach((h) => h.remove());
});

const bundleOf = async (opaque: boolean): Promise<AvatarBundle> => Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await portrait(opaque) });

describe("rigForBundle", () => {
  it("reads the alpha of a cut-out portrait and returns null for an opaque one", async () => {
    const alpha = imageAlpha(await portrait(false), SIZE);
    expect(alpha?.length).toBe(SIZE * SIZE);
    expect(alpha?.[Math.round(chin[1]) * SIZE + Math.round(chin[0])]).toBe(255);
    expect(alpha?.[0]).toBe(0);
    expect(imageAlpha(await portrait(true), SIZE)).toBeNull();
  });

  it("puts the head ring on the hair contour of a cut-out portrait", async () => {
    const rig = rigForBundle(await bundleOf(false));
    const expected = headRegion(imageAlpha((await bundleOf(false)).image, SIZE), SIZE, lm);
    expect(Array.from(rig.positions.subarray(HEAD_RING * 2, (HEAD_RING + HEAD_POINTS) * 2))).toEqual(Array.from(expected));
    const ringTop = Math.min(...Array.from({ length: HEAD_POINTS }, (_, k) => rig.positions[(HEAD_RING + k) * 2 + 1] ?? 0));
    expect(Math.abs(ringTop - (hairTop - 2))).toBeLessThan(4);
  });

  it("uses the opaque fallback when the portrait has no transparency", async () => {
    const rig = rigForBundle(await bundleOf(true));
    expect(rig.positions).toEqual(buildRig(fixtureLandmarks(), SIZE).positions);
  });

  it("uses the ellipse fallback when OffscreenCanvas is missing", async () => {
    const cutOut = await bundleOf(false);
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect(imageAlpha(cutOut.image, SIZE)).toBeNull();
    expect(rigForBundle(cutOut).positions).toEqual(fallback());
  });

  it("uses the ellipse fallback when reading the pixels throws (a tainted image)", async () => {
    const cutOut = await bundleOf(false);
    vi.spyOn(OffscreenCanvasRenderingContext2D.prototype, "getImageData").mockImplementation(() => {
      throw new DOMException("The canvas has been tainted by cross-origin data.", "SecurityError");
    });
    expect(imageAlpha(cutOut.image, SIZE)).toBeNull();
    expect(rigForBundle(cutOut).positions).toEqual(fallback());
  });

  it("uses the ellipse fallback when the 2D context is unavailable", async () => {
    const cutOut = await bundleOf(false);
    vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);
    expect(imageAlpha(cutOut.image, SIZE)).toBeNull();
  });
});

describe("createAvatar without OffscreenCanvas", () => {
  it.each(["canvas2d", "webgl"] as const)("mounts and renders on %s with the ellipse-rig head", async (renderer) => {
    const cutOut = await bundleOf(false);
    vi.stubGlobal("OffscreenCanvas", undefined);
    const draws = [vi.spyOn(CanvasRenderingContext2D.prototype, "drawImage"), vi.spyOn(WebGL2RenderingContext.prototype, "drawElements")];
    const host = document.createElement("div");
    document.body.appendChild(host);
    hosts.push(host);
    const avatar = await createAvatar({ container: host, avatar: cutOut, size: 320, renderer, behavior: { blink: false, gaze: false, idleMotion: false } });
    avatars.push(avatar);
    expect(avatar.renderer).toBe(renderer);
    const end = performance.now() + 3000;
    while (draws.every((d) => d.mock.calls.length < 3) && performance.now() < end) await new Promise((r) => setTimeout(r, 16));
    expect(Math.max(...draws.map((d) => d.mock.calls.length))).toBeGreaterThanOrEqual(3);
    if (renderer !== "canvas2d") return;
    const canvas = host.querySelector("canvas") as HTMLCanvasElement;
    const scale = canvas.width / SIZE;
    const at = (x: number, y: number): number => (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3] ?? 0;
    expect(at(top[0], (top[1] + chin[1]) / 2)).toBe(255);
    expect(at(4, 4)).toBe(0);
  });
});
