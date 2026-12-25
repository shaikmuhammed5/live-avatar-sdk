import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import type { AvatarBundle, AvatarManifest } from "./core/bundle";
import { buildRig } from "./face/rig";
import { deformRig } from "./face/deform";
import { NEUTRAL_PARAMS, type FaceParams } from "./face/params";
import { buildEyeOverlays } from "./render/eyes";
import { buildMouthInterior } from "./render/mouth";
import { createCanvas2DRenderer } from "./render/canvas2d";
import { createWebGL2Renderer } from "./render/webgl2";
import type { Renderer } from "./render/types";
import { fixtureLandmarks, fixtureTexture } from "./testing/fixture";

const SIZE = 640;
const CSS_PX = 320;
const PARAMS: FaceParams = Object.freeze({ ...NEUTRAL_PARAMS, jawOpen: 0.6, gazeX: 0.5, lidCloseR: 0.5 });
const TOLERANCE = { comparatorName: "pixelmatch", comparatorOptions: { allowedMismatchedPixelRatio: 0.01 } } as const;

const manifest: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Fixture",
  image: "fixture.png",
  size: SIZE,
  style: "photo",
  landmarks: "",
  colors: Object.freeze({ lip: "#b04a5a", eye: "#2a1c14" }),
  teethVisible: false,
});

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

/** The procedural fixture is deterministic and direct rendering involves no PRNG, so the frame is fully reproducible. */
async function renderFixture(renderer: Renderer): Promise<HTMLCanvasElement> {
  const bundle: AvatarBundle = Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(fixtureTexture(SIZE)) });
  const rig = buildRig(bundle.landmarks, SIZE);
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  document.body.appendChild(canvas);
  renderer.init(canvas, bundle, rig);
  renderer.resize(CSS_PX);
  const verts = deformRig(rig, PARAMS, new Float32Array(rig.vertexCount * 2));
  const mouth = buildMouthInterior(rig, verts, PARAMS, manifest.colors, manifest.teethVisible);
  renderer.draw({ vertices: verts, mouth, eyes: buildEyeOverlays(rig, verts, PARAMS), opacity: 1 });
  cleanups.push(() => {
    renderer.destroy();
    canvas.remove();
  });
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return canvas;
}

describe("visual baselines (fixture avatar, jawOpen 0.6, gazeX 0.5, lidCloseR 0.5)", () => {
  it("canvas2d matches its baseline within 1% of pixels", async () => {
    const canvas = await renderFixture(createCanvas2DRenderer());
    await expect.element(page.elementLocator(canvas)).toMatchScreenshot("fixture-canvas2d", TOLERANCE);
  });

  it("webgl matches its baseline within 1% of pixels", async () => {
    const canvas = await renderFixture(createWebGL2Renderer());
    await expect.element(page.elementLocator(canvas)).toMatchScreenshot("fixture-webgl", TOLERANCE);
  });
});
