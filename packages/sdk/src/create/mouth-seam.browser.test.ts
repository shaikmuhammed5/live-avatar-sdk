import { beforeEach, describe, expect, it, vi } from "vitest";
import { FACE_OVAL, LEFT_EYE, LIPS_INNER_LOWER, LIPS_INNER_UPPER, RIGHT_EYE } from "../face/indices";
import { innerLipLineY } from "../face/weights";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { CROP_SIZE } from "./crop";
import { detectFaces } from "./detect";
import { createAvatarFromPhoto } from "./index";
import { refineMouthSeam } from "./mouth-seam";

vi.mock("./detect", () => ({ detectFaces: vi.fn() }));

const INK_ABOVE = 6;
const PHOTO = 900;
const PLACE = { x: 150, y: 100, size: 600 } as const;

type Ctx = OffscreenCanvasRenderingContext2D;

const lmPx = (): Float32Array => Float32Array.from(fixtureLandmarks(), (v) => v * CROP_SIZE);
const at = (pts: Float32Array, i: number): readonly [number, number] => [pts[i * 2] ?? 0, pts[i * 2 + 1] ?? 0];

function trace(ctx: Ctx, pts: Float32Array, ids: readonly number[]): void {
  ctx.beginPath();
  ids.forEach((id, k) => (k === 0 ? ctx.moveTo(...at(pts, id)) : ctx.lineTo(...at(pts, id))));
  ctx.closePath();
}

/** Anime-style portrait: flat skin oval, dark eyes, an ink mouth line INK_ABOVE px above the landmark seam and a short lower-lip dash under it. */
function drawnFace(): OffscreenCanvas {
  const pts = lmPx();
  const canvas = new OffscreenCanvas(CROP_SIZE, CROP_SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#7fb3c8";
  ctx.fillRect(0, 0, CROP_SIZE, CROP_SIZE);
  ctx.fillStyle = "#e0a070";
  trace(ctx, pts, FACE_OVAL);
  ctx.fill();
  ctx.fillStyle = "#2a1c14";
  [RIGHT_EYE, LEFT_EYE].forEach((eye) => {
    trace(ctx, pts, [eye.outer, ...eye.upper, eye.inner, ...[...eye.lower].reverse()]);
    ctx.fill();
  });
  const [x0, x1] = [at(pts, LIPS_INNER_UPPER[0] ?? 0)[0] - 4, at(pts, LIPS_INNER_UPPER[LIPS_INNER_UPPER.length - 1] ?? 0)[0] + 4];
  ctx.strokeStyle = "#301a12";
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let x = x0; x <= x1; x += 2) ctx.lineTo(x, innerLipLineY(pts, x) - INK_ABOVE);
  ctx.stroke();
  const mid = (x0 + x1) / 2;
  ctx.beginPath();
  ctx.moveTo(mid - 8, innerLipLineY(pts, mid) + 9);
  ctx.lineTo(mid + 8, innerLipLineY(pts, mid) + 9);
  ctx.stroke();
  return canvas;
}

/** Worst miss between the seam of pts and the reference seam moved by offset, both in pts' frame; pts = s * reference + t, read from the forehead and chin. */
function seamError(pts: Float32Array, reference: Float32Array, offset: number): number {
  const [[ax, ay], [bx, by], [rx, ry], [qx, qy]] = [at(pts, 10), at(pts, 152), at(reference, 10), at(reference, 152)];
  const s = Math.hypot(bx - ax, by - ay) / Math.hypot(qx - rx, qy - ry);
  const [tx, ty] = [ax - s * rx, ay - s * ry];
  return Math.max(...LIPS_INNER_UPPER.map((id, k) => {
    const [x, yu] = at(pts, id);
    const yl = at(pts, LIPS_INNER_LOWER[k] ?? id)[1];
    return Math.abs((yu + yl) / 2 - (s * (innerLipLineY(reference, (x - tx) / s) + offset) + ty));
  }));
}

async function photoOf(face: OffscreenCanvas): Promise<Blob> {
  const canvas = new OffscreenCanvas(PHOTO, PHOTO);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#7fb3c8";
  ctx.fillRect(0, 0, PHOTO, PHOTO);
  ctx.drawImage(face, PLACE.x, PLACE.y, PLACE.size, PLACE.size);
  return canvas.convertToBlob({ type: "image/png" });
}

beforeEach(() => {
  const photoLandmarks = fixtureLandmarks().map((v, i) => (v * PLACE.size + (i % 2 === 0 ? PLACE.x : PLACE.y)) / PHOTO);
  vi.mocked(detectFaces).mockReset();
  vi.mocked(detectFaces).mockResolvedValue([photoLandmarks]);
});

describe("mouth seam refinement on canvas-drawn faces", () => {
  it("snaps the seam onto a drawn ink line 6 px above it, within 1 px", () => {
    const face = drawnFace();
    const ctx = face.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    const pts = lmPx();
    const out = refineMouthSeam(ctx.getImageData(0, 0, CROP_SIZE, CROP_SIZE), pts);
    expect(seamError(pts, pts, -INK_ABOVE)).toBeGreaterThan(5);
    expect(seamError(out, pts, -INK_ABOVE)).toBeLessThan(1);
  });

  it("createAvatarFromPhoto refines a drawn portrait and leaves a photo-like one within 1 px", async () => {
    const drawn = await createAvatarFromPhoto(await photoOf(drawnFace()), { removeBackground: false });
    const photo = await createAvatarFromPhoto(await photoOf(fixtureTexture(CROP_SIZE)), { removeBackground: false });
    if (!drawn.ok || !photo.ok) throw new Error("expected ok");
    const toPx = (lm: Float32Array): Float32Array => Float32Array.from(lm, (v) => v * CROP_SIZE);
    const reference = lmPx();
    expect(seamError(toPx(drawn.bundle.landmarks), reference, -INK_ABOVE)).toBeLessThan(1);
    expect(seamError(toPx(photo.bundle.landmarks), reference, 0)).toBeLessThan(1);
  });
});
