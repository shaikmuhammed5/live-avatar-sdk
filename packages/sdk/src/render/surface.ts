/** A detached 2D drawing surface: an OffscreenCanvas where available, else a canvas element. */
export type Surface = OffscreenCanvas | HTMLCanvasElement;
export type SurfaceContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** A width x height surface, or null when neither OffscreenCanvas nor a document is available. */
export function createSurface(width: number, height: number): Surface | null {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  return canvas;
}

/** The surface's 2D context, or null when the browser refuses one. */
export function surfaceContext(surface: Surface): SurfaceContext | null {
  return typeof HTMLCanvasElement !== "undefined" && surface instanceof HTMLCanvasElement ? surface.getContext("2d") : (surface as OffscreenCanvas).getContext("2d");
}

/** Frees the surface's pixels. */
export function releaseSurface(surface: Surface): void {
  [surface.width, surface.height] = [0, 0];
}
