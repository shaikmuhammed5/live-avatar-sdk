import type { AvatarBundle } from "../core/bundle.js";
import type { Rig } from "../face/rig.js";
import { createCanvas2DRenderer } from "../render/canvas2d.js";
import type { Renderer } from "../render/types.js";
import { canCreateWebGL2, createWebGL2Renderer } from "../render/webgl2.js";

export type RendererPreference = "auto" | "webgl" | "canvas2d";
export type RendererKind = "webgl" | "canvas2d";

export const MAX_LIVE_WEBGL = 8;

let liveWebgl = 0;

export function selectRenderer(pref: RendererPreference, live: number, webglAvailable: boolean): RendererKind {
  if (pref === "canvas2d" || !webglAvailable) return "canvas2d";
  if (pref === "webgl") return "webgl";
  return live >= MAX_LIVE_WEBGL ? "canvas2d" : "webgl";
}

export function liveWebglCount(): number {
  return liveWebgl;
}

export interface MountRequest {
  readonly parent: HTMLElement;
  readonly before: Node | null;
  readonly bundle: AvatarBundle;
  readonly rig: Rig;
  readonly pref: RendererPreference;
  readonly size: number;
  /** Live WebGL contexts that this mount will not replace. */
  readonly live: number;
}

export interface Mounted {
  readonly renderer: Renderer;
  readonly canvas: HTMLCanvasElement;
  /** Set when WebGL was chosen but its init threw, so Canvas 2D took over. */
  readonly fallbackCause?: unknown;
}

function freshCanvas(req: MountRequest): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.style.position = "absolute";
  canvas.style.left = "0";
  canvas.style.top = "0";
  canvas.style.display = "block";
  req.parent.insertBefore(canvas, req.before);
  return canvas;
}

function mountCanvas2D(req: MountRequest): Mounted {
  const canvas = freshCanvas(req);
  const renderer = createCanvas2DRenderer();
  try {
    renderer.init(canvas, req.bundle, req.rig);
  } catch (error) {
    canvas.remove();
    throw error;
  }
  renderer.resize(req.size);
  return { renderer, canvas };
}

function tryMountWebGL(req: MountRequest): Mounted | { readonly cause: unknown } {
  const canvas = freshCanvas(req);
  const renderer = createWebGL2Renderer();
  try {
    renderer.init(canvas, req.bundle, req.rig);
  } catch (cause) {
    renderer.destroy();
    canvas.remove();
    return { cause };
  }
  liveWebgl += 1;
  renderer.resize(req.size);
  return { renderer, canvas };
}

/** Creates a canvas inside `parent` and initialises the chosen renderer; a failed WebGL init falls back to Canvas 2D on a new canvas. */
export function mountRenderer(req: MountRequest): Mounted {
  const wantsWebgl = req.pref !== "canvas2d" && (req.pref === "webgl" || req.live < MAX_LIVE_WEBGL);
  const kind = selectRenderer(req.pref, req.live, wantsWebgl && canCreateWebGL2());
  if (kind === "canvas2d") return mountCanvas2D(req);
  const result = tryMountWebGL(req);
  if ("renderer" in result) return result;
  return { ...mountCanvas2D(req), fallbackCause: result.cause };
}

/** Destroys the renderer, removes its canvas and releases its WebGL slot. */
export function unmountRenderer({ renderer, canvas }: Mounted): void {
  if (renderer.kind === "webgl") liveWebgl = Math.max(0, liveWebgl - 1);
  renderer.destroy();
  canvas.remove();
}
