import { AvatarError } from "../core/errors.js";

export interface Pixels {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

function context2d(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new AvatarError("CREATE_FAILED", "2d canvas is not available");
  return ctx;
}

export function bitmapToPixels(img: ImageBitmap): Pixels {
  const ctx = context2d(img.width, img.height);
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
  return { data, width, height };
}

export function pixelsToBitmap(p: Pixels): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), {
    premultiplyAlpha: "none",
  });
}
