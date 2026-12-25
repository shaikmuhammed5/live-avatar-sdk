import type { AvatarBundle } from "../core/bundle.js";
import type { AvatarError } from "../core/errors.js";
import type { ConversationState } from "../motion/state.js";
import type { Rig } from "../face/rig.js";
import { deformRig, headAffine } from "../face/deform.js";
import type { FaceParams } from "../face/params.js";
import { buildMouthInterior } from "../render/mouth.js";
import { buildEyeOverlays } from "../render/eyes.js";
import type { Emitter } from "./emitter.js";
import { liveWebglCount, mountRenderer, unmountRenderer, type Mounted, type RendererPreference } from "./select.js";

export type RendererFallbackDetail =
  | { readonly reason: "context-lost" }
  | { readonly reason: "init-failed"; readonly error: unknown };

/** Detail passed to `on()` listeners, per event. */
export interface AvatarEventMap {
  readonly ready: undefined;
  readonly error: AvatarError;
  readonly rendererfallback: RendererFallbackDetail;
  readonly statechange: ConversationState;
}

export type AvatarEvent = keyof AvatarEventMap;

const LOST_RESTORE_MS = 500;

export interface Host {
  readonly wrapper: HTMLElement;
  readonly pref: RendererPreference;
  readonly size: number;
  readonly events: Emitter<AvatarEvent>;
  readonly timers: Set<ReturnType<typeof setTimeout>>;
  readonly onLost: (mounted: Mounted) => void;
}

export interface Layer {
  readonly bundle: AvatarBundle;
  readonly rig: Rig;
  readonly mounted: Mounted;
  readonly verts: Float32Array;
  readonly head: Float64Array;
  readonly unwatch: () => void;
}

export function later(host: Host, fn: () => void, ms = 0): ReturnType<typeof setTimeout> {
  const timer = setTimeout(() => {
    host.timers.delete(timer);
    fn();
  }, ms);
  host.timers.add(timer);
  return timer;
}

export function watchLoss(host: Host, mounted: Mounted): () => void {
  if (mounted.renderer.kind !== "webgl") return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  const cancel = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    host.timers.delete(timer as ReturnType<typeof setTimeout>);
    timer = undefined;
  };
  mounted.renderer.onLost(() => {
    if (!active) return;
    cancel();
    timer = later(host, () => active && host.onLost(mounted), LOST_RESTORE_MS);
  });
  // Only a restore the renderer confirms (resources rebuilt) cancels the fallback; a failed rebuild reports loss again.
  mounted.renderer.onRestored(() => active && cancel());
  return () => {
    active = false;
    cancel();
  };
}

export function createLayer(host: Host, bundle: AvatarBundle, rig: Rig, before: Node | null, replacing: number, pref = host.pref): Layer {
  const mounted = mountRenderer({ parent: host.wrapper, before, bundle, rig, pref, size: host.size, live: liveWebglCount() - replacing });
  if (mounted.fallbackCause !== undefined) {
    later(host, () => host.events.emit("rendererfallback", { reason: "init-failed", error: mounted.fallbackCause }));
  }
  return { bundle, rig, mounted, verts: new Float32Array(rig.vertexCount * 2), head: new Float64Array(6), unwatch: watchLoss(host, mounted) };
}

export function disposeLayer(layer: Layer): void {
  layer.unwatch();
  unmountRenderer(layer.mounted);
}

export function drawLayer(layer: Layer, params: FaceParams, opacity: number): void {
  const { rig, bundle } = layer;
  const vertices = deformRig(rig, params, layer.verts);
  layer.mounted.renderer.draw({
    vertices,
    mouth: buildMouthInterior(rig, vertices, params, bundle.manifest.colors, bundle.manifest.teethVisible),
    eyes: buildEyeOverlays(rig, vertices, params),
    opacity,
    head: headAffine(rig, params, layer.head),
  });
}
