import { loadAvatar, type AvatarBundle, type AvatarManifest, type LoadAvatarOptions } from "../core/bundle.js";
import { AvatarError, toAvatarError } from "../core/errors.js";
import { getSharedAudioContext, onFirstGestureResume } from "../audio/context.js";
import { createAudioTap, type AudioSourceInput, type AudioTap } from "../audio/tap.js";
import type { Rig } from "../face/rig.js";
import { rigForBundle } from "./bundle-rig.js";
import { appendTimeline, normalizeTimeline, sampleTimeline } from "../visemes/timeline.js";
import { mixMouth } from "../visemes/mix.js";
import { INITIAL_SHAPE_STATE, shapeMouth, type ShapeState } from "../audio/shape.js";
import type { AudioClock, VisemeTimeline } from "../visemes/types.js";
import { createBehavior, resolveBehavior, stepBehavior, type Behavior, type BehaviorOptions, type BehaviorOverrides } from "../motion/behavior.js";
import type { ConversationState } from "../motion/state.js";
import { clampDt, subscribeFrame } from "./scheduler.js";
import type { Mounted, RendererKind, RendererPreference } from "./select.js";
import { createEmitter, type Listener } from "./emitter.js";
import { createLayer, disposeLayer, drawLayer, later, type AvatarEvent, type AvatarEventMap, type Host, type Layer } from "./layer.js";
import { checkBundle, validateOptions } from "./validate.js";

export type { AvatarEvent, AvatarEventMap, RendererFallbackDetail } from "./layer.js";

/** A built-in avatar id such as "real-as-f-4", a manifest URL, a manifest object, or a loaded bundle. */
export type AvatarSource = string | AvatarManifest | AvatarBundle;

export interface CreateAvatarOptions {
  readonly container: HTMLElement;
  readonly avatar: AvatarSource;
  readonly renderer?: RendererPreference;
  readonly size?: number;
  /** Any subset of BehaviorOptions; `audio` is merged over the default tuning. */
  readonly behavior?: BehaviorOverrides;
  readonly audioContext?: AudioContext;
  /** Base for a relative manifest URL, or for the image path of a manifest object (also used by swapAvatar). */
  readonly baseUrl?: string;
  /** Fetch used to load manifests and images (also used by swapAvatar). */
  readonly fetch?: typeof fetch;
  /** Where built-in avatar ids such as "real-as-f-4" load from (also used by swapAvatar); defaults to the CDN. */
  readonly avatarBase?: string;
}

export interface LiveAvatar {
  readonly renderer: RendererKind;
  readonly state: ConversationState;
  attachAudio(src: AudioSourceInput): void;
  attachMicrophone(stream: MediaStream): void;
  setVisemes(tl: readonly unknown[], clock?: AudioClock): void;
  pushVisemes(events: readonly unknown[]): void;
  clearVisemes(): void;
  setState(s: ConversationState | "auto"): void;
  /** Newest call wins: a call superseded by a later swapAvatar resolves without effect and emits no "error". */
  swapAvatar(next: AvatarSource, opts?: { readonly crossfadeMs?: number }): Promise<void>;
  on<E extends AvatarEvent>(ev: E, fn: (detail: AvatarEventMap[E]) => void): () => void;
  destroy(): void;
}

/** Alias of LiveAvatar, for code where the React component of the same name is also in scope. */
export type LiveAvatarHandle = LiveAvatar;

const DEFAULT_SIZE = 512;
const DEFAULT_CROSSFADE_MS = 300;
const STATES: readonly ConversationState[] = ["idle", "listening", "talking"];
const EMPTY_TIMELINE: VisemeTimeline = Object.freeze([]);


interface Fade {
  readonly layer: Layer;
  readonly start: number;
  readonly durationMs: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: () => void;
}

/** Internal mutable runtime state; never exposed. */
interface Runtime {
  readonly host: Host;
  readonly tap: AudioTap;
  readonly load: LoadAvatarOptions;
  readonly cleanups: (() => void)[];
  primary: Layer;
  fade: Fade | null;
  swapSeq: number;
  behavior: Behavior;
  mode: number;
  shape: ShapeState;
  state: ConversationState;
  forced: ConversationState | undefined;
  timeline: VisemeTimeline;
  clock: AudioClock | null;
  visemeStart: number | null;
  media: HTMLMediaElement | null;
  inView: boolean;
  pageHidden: boolean;
  readyFired: boolean;
  failed: boolean;
  destroyed: boolean;
}

const isBundle = (src: AvatarSource): src is AvatarBundle => typeof src === "object" && src !== null && "manifest" in src;
const resolveBundle = async (src: AvatarSource, load: LoadAvatarOptions): Promise<AvatarBundle> =>
  checkBundle(isBundle(src) ? src : await loadAvatar(src, load));
const failure = (cause: unknown): AvatarError => toAvatarError(cause, "FRAME_FAILED", "avatar renderer failed");


function fallbackLayer(rt: Runtime, lost: Mounted): void {
  const isPrimary = rt.primary.mounted === lost;
  const current = isPrimary ? rt.primary : rt.fade?.layer.mounted === lost ? rt.fade.layer : null;
  if (!current || rt.destroyed) return;
  let next: Layer;
  try {
    next = createLayer(rt.host, current.bundle, current.rig, lost.canvas, 1, "canvas2d");
  } catch (error) {
    rt.host.events.emit("error", failure(error));
    return;
  }
  disposeLayer(current);
  if (isPrimary) rt.primary = next;
  else if (rt.fade) rt.fade = { ...rt.fade, layer: next };
  rt.host.events.emit("rendererfallback", { reason: "context-lost" });
}


function visemeTime(rt: Runtime, now: number): number {
  if (rt.clock) return rt.clock();
  if (rt.media) return rt.media.currentTime;
  return rt.visemeStart === null ? 0 : (now - rt.visemeStart) / 1000;
}

function stepFrame(rt: Runtime, now: number, rawDt: number): void {
  const dt = clampDt(rawDt);
  const reading = rt.tap.read();
  const sample = sampleTimeline(rt.timeline, visemeTime(rt, performance.now()));
  const shaped = shapeMouth(reading.speech, rt.shape, dt);
  rt.shape = shaped.state;
  const mixed = mixMouth(shaped.features, shaped.press, sample, rt.mode, dt);
  const input = { dt, now, speech: reading.speech, micRms: reading.micRms, mouth: mixed.mouth, forced: rt.forced };
  const step = stepBehavior(rt.behavior, input);
  rt.mode = mixed.mode;
  rt.behavior = step.behavior;
  drawLayer(rt.primary, step.params, 1);
  const { fade } = rt;
  if (fade) drawLayer(fade.layer, step.params, Math.min(1, (performance.now() - fade.start) / Math.max(1, fade.durationMs)));
  if (step.state !== rt.state) {
    rt.state = step.state;
    rt.host.events.emit("statechange", step.state);
  }
}

/** A frame failure pauses this avatar and is reported once as "error"; other avatars keep animating. */
function renderFrame(rt: Runtime, now: number, rawDt: number): void {
  if (rt.destroyed || rt.failed || !rt.inView || rt.pageHidden) return;
  try {
    stepFrame(rt, now, rawDt);
  } catch (cause) {
    rt.failed = true;
    rt.host.events.emit("error", toAvatarError(cause, "FRAME_FAILED", "avatar frame failed"));
  }
}

function finishFade(rt: Runtime): void {
  const { fade } = rt;
  if (!fade) return;
  clearTimeout(fade.timer);
  rt.host.timers.delete(fade.timer);
  rt.fade = null;
  disposeLayer(rt.primary);
  rt.primary = fade.layer;
  fade.resolve();
}

async function swap(rt: Runtime, next: AvatarSource, crossfadeMs: number | undefined): Promise<void> {
  if (rt.destroyed) return;
  const seq = ++rt.swapSeq;
  let layer: Layer;
  try {
    const bundle = await resolveBundle(next, rt.load);
    const rig: Rig = rigForBundle(bundle);
    if (rt.destroyed || seq !== rt.swapSeq) return;
    finishFade(rt);
    layer = createLayer(rt.host, bundle, rig, null, rt.primary.mounted.renderer.kind === "webgl" ? 1 : 0);
  } catch (cause) {
    if (seq !== rt.swapSeq) return;
    const error = failure(cause);
    if (!rt.destroyed) rt.host.events.emit("error", error);
    throw error;
  }
  rt.failed = false;
  const durationMs = Math.max(0, crossfadeMs ?? DEFAULT_CROSSFADE_MS);
  await new Promise<void>((resolve) => {
    const timer = later(rt.host, () => finishFade(rt), durationMs);
    rt.fade = { layer, start: performance.now(), durationMs, timer, resolve };
  });
}

function watchVisibility(rt: Runtime): void {
  const onVisibility = (): void => {
    rt.pageHidden = document.hidden;
  };
  document.addEventListener("visibilitychange", onVisibility);
  rt.cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
  if (typeof IntersectionObserver === "undefined") return;
  const observer = new IntersectionObserver((entries) => {
    const last = entries[entries.length - 1];
    if (last) rt.inView = last.isIntersecting;
  });
  observer.observe(rt.host.wrapper);
  rt.cleanups.push(() => observer.disconnect());
}

function destroyRuntime(rt: Runtime): void {
  if (rt.destroyed) return;
  rt.destroyed = true;
  rt.cleanups.splice(0).forEach((fn) => fn());
  rt.tap.detach();
  const { fade } = rt;
  rt.fade = null;
  if (fade) {
    disposeLayer(fade.layer);
    fade.resolve();
  }
  disposeLayer(rt.primary);
  rt.host.timers.forEach((timer) => clearTimeout(timer));
  rt.host.timers.clear();
  rt.host.wrapper.remove();
  rt.host.events.clear();
}

function subscribe(rt: Runtime, ev: AvatarEvent, fn: Listener): () => void {
  if (rt.destroyed) return () => undefined;
  let subscribed = true;
  const off = rt.host.events.on(ev, fn);
  if (ev === "ready" && rt.readyFired) later(rt.host, () => subscribed && fn(undefined));
  return () => {
    subscribed = false;
    off();
  };
}

function setState(rt: Runtime, s: ConversationState | "auto"): void {
  if (s !== "auto" && !STATES.includes(s)) throw new AvatarError("INVALID_INPUT", `unknown state: ${String(s)}`);
  rt.forced = s === "auto" ? undefined : s;
}

function api(rt: Runtime): LiveAvatar {
  const alive = (): boolean => !rt.destroyed;
  return Object.freeze({
    get renderer() {
      return rt.primary.mounted.renderer.kind;
    },
    get state() {
      return rt.state;
    },
    attachAudio(src: AudioSourceInput) {
      if (!alive()) return;
      rt.tap.attach(src);
      rt.media = src instanceof HTMLMediaElement ? src : null;
    },
    attachMicrophone(stream: MediaStream) {
      if (alive()) rt.tap.attachMicrophone(stream);
    },
    setVisemes(tl: readonly unknown[], clock?: AudioClock) {
      rt.timeline = normalizeTimeline(tl);
      rt.clock = clock ?? null;
      rt.visemeStart = performance.now();
    },
    pushVisemes(events: readonly unknown[]) {
      rt.timeline = appendTimeline(rt.timeline, events);
      rt.visemeStart ??= performance.now();
    },
    clearVisemes() {
      rt.timeline = EMPTY_TIMELINE;
      rt.clock = null;
      rt.visemeStart = null;
    },
    setState: (s: ConversationState | "auto") => setState(rt, s),
    swapAvatar: (next: AvatarSource, opts?: { readonly crossfadeMs?: number }) => swap(rt, next, opts?.crossfadeMs),
    on: <E extends AvatarEvent>(ev: E, fn: (detail: AvatarEventMap[E]) => void) => subscribe(rt, ev, fn as Listener),
    destroy: () => destroyRuntime(rt),
  });
}

function createHost(opts: CreateAvatarOptions, onLost: (mounted: Mounted) => void): Host {
  const size = opts.size ?? (opts.container.clientWidth || DEFAULT_SIZE);
  const wrapper = document.createElement("div");
  wrapper.style.position = "relative";
  wrapper.style.width = `${size}px`;
  wrapper.style.height = `${size}px`;
  opts.container.appendChild(wrapper);
  return { wrapper, pref: opts.renderer ?? "auto", size, events: createEmitter<AvatarEvent>(), timers: new Set(), onLost };
}

function startAudio(opts: CreateAvatarOptions, behavior: BehaviorOptions): AudioHandle {
  const ctx = getSharedAudioContext(opts.audioContext);
  const stopGesture = ctx.state === "suspended" ? onFirstGestureResume(ctx) : () => undefined;
  return { tap: createAudioTap(ctx, behavior.audio), stop: stopGesture };
}

interface AudioHandle {
  readonly tap: AudioTap;
  readonly stop: () => void;
}

function initRuntime(host: Host, primary: Layer, audio: AudioHandle, behavior: BehaviorOptions, load: LoadAvatarOptions): Runtime {
  return {
    host,
    tap: audio.tap,
    load,
    cleanups: [audio.stop],
    primary,
    fade: null,
    swapSeq: 0,
    behavior: createBehavior(behavior),
    mode: 0,
    shape: INITIAL_SHAPE_STATE,
    state: "idle",
    forced: undefined,
    timeline: EMPTY_TIMELINE,
    clock: null,
    visemeStart: null,
    media: null,
    inView: true,
    pageHidden: document.hidden === true,
    readyFired: false,
    failed: false,
    destroyed: false,
  };
}

export async function createAvatar(opts: CreateAvatarOptions): Promise<LiveAvatar> {
  validateOptions(opts);
  const behaviorOpts = resolveBehavior(opts.behavior);
  const load: LoadAvatarOptions = Object.freeze({ baseUrl: opts.baseUrl, fetch: opts.fetch, avatarBase: opts.avatarBase });
  const bundle = await resolveBundle(opts.avatar, load);
  const rig = rigForBundle(bundle);
  let runtime: Runtime | undefined;
  const host = createHost(opts, (mounted) => runtime && fallbackLayer(runtime, mounted));
  let primary: Layer;
  try {
    primary = createLayer(host, bundle, rig, null, 0);
  } catch (error) {
    host.wrapper.remove();
    throw error;
  }
  const rt = initRuntime(host, primary, startAudio(opts, behaviorOpts), behaviorOpts, load);
  runtime = rt;
  watchVisibility(rt);
  rt.cleanups.push(subscribeFrame((now, dt) => renderFrame(rt, now, dt)));
  later(host, () => {
    rt.readyFired = true;
    host.events.emit("ready");
  });
  return api(rt);
}
