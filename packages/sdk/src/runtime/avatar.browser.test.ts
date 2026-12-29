import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { getSharedAudioContext } from "../audio/context";
import { buildRig } from "../face/rig";
import { deformRig } from "../face/deform";
import { NEUTRAL_PARAMS } from "../face/params";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { canCreateWebGL2 } from "../render/webgl2";
import { createAvatar, type CreateAvatarOptions, type LiveAvatar } from "./avatar";
import { liveWebglCount } from "./select";

const SIZE = 640;
const UPPER_MID = 13;
const QUIET = Object.freeze({ blink: false, gaze: false, idleMotion: false, nodStrength: 0 });

const manifest: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Fixture",
  image: "fixture.png",
  size: SIZE,
  style: "photo",
  landmarks: encodeLandmarks(fixtureLandmarks()),
  colors: Object.freeze({ lip: "#b04a5a", eye: "#2a1c14" }),
  teethVisible: false,
});

let bundle: AvatarBundle;
const avatars: LiveAvatar[] = [];
const containers: HTMLElement[] = [];
const contexts: AudioContext[] = [];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const luma = ([r = 0, g = 0, b = 0]: Uint8ClampedArray): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function makeContainer(): HTMLElement {
  const el = document.createElement("div");
  el.style.width = "320px";
  document.body.appendChild(el);
  containers.push(el);
  return el;
}

async function make(opts: Partial<CreateAvatarOptions> = {}): Promise<LiveAvatar> {
  const avatar = await createAvatar({ container: makeContainer(), avatar: bundle, size: 320, ...opts });
  avatars.push(avatar);
  return avatar;
}

async function runningContext(): Promise<AudioContext> {
  const ctx = new AudioContext();
  contexts.push(ctx);
  if (ctx.state !== "running") await ctx.resume().catch(() => undefined);
  return ctx;
}

function drawSpy(): () => number {
  const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
  const gl = vi.spyOn(WebGL2RenderingContext.prototype, "drawElements");
  return () => clear.mock.calls.length + gl.mock.calls.length;
}

function canvasesIn(el: HTMLElement): HTMLCanvasElement[] {
  return [...el.querySelectorAll("canvas")];
}

async function pollUntil(check: () => boolean, maxMs = 2000): Promise<boolean> {
  const end = performance.now() + maxMs;
  while (performance.now() < end) {
    if (check()) return true;
    await sleep(16);
  }
  return check();
}

beforeAll(async () => {
  bundle = Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(fixtureTexture(SIZE)) });
});

afterEach(async () => {
  vi.restoreAllMocks();
  avatars.splice(0).forEach((a) => a.destroy());
  containers.splice(0).forEach((c) => c.remove());
  window.scrollTo(0, 0);
  while (contexts.length > 0) await contexts.pop()!.close().catch(() => undefined);
});

describe("createAvatar", () => {
  it("ready fires and canvas is in container", async () => {
    const avatar = await make();
    const ready = await new Promise<boolean>((resolve) => avatar.on("ready", () => resolve(true)));
    expect(ready).toBe(true);
    const container = containers[0]!;
    expect(canvasesIn(container)).toHaveLength(1);
    expect(canvasesIn(container)[0]?.style.width).toBe("320px");
  });

  it("ready is delivered to listeners that subscribe after it fired", async () => {
    const avatar = await make();
    await sleep(50);
    const late = await new Promise<boolean>((resolve) => avatar.on("ready", () => resolve(true)));
    expect(late).toBe(true);
  });

  it("suspended AudioContext: createAvatar resolves, frames render, no throw", async () => {
    const ctx = new AudioContext();
    contexts.push(ctx);
    if (ctx.state === "running") await ctx.suspend();
    const resume = vi.spyOn(ctx, "resume").mockResolvedValue();
    const draws = drawSpy();
    const avatar = await make({ audioContext: ctx, behavior: { seed: 7 } });
    expect(ctx.state).toBe("suspended");
    expect(await pollUntil(() => draws() >= 5)).toBe(true);
    expect(avatar.state).toBe("idle");
    window.dispatchEvent(new Event("pointerdown"));
    await sleep(0);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("context loss switches to canvas2d and emits rendererfallback, frames keep rendering", async () => {
    expect(canCreateWebGL2()).toBe(true);
    const avatar = await make({ renderer: "webgl" });
    expect(avatar.renderer).toBe("webgl");
    const container = containers[0]!;
    const fallback = vi.fn();
    avatar.on("rendererfallback", fallback);
    const glCanvas = canvasesIn(container)[0]!;
    glCanvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    await sleep(300);
    expect(avatar.renderer).toBe("webgl");
    expect(await pollUntil(() => avatar.renderer === "canvas2d", 1500)).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(1);
    const canvases = canvasesIn(container);
    expect(canvases).toHaveLength(1);
    expect(canvases[0]).not.toBe(glCanvas);
    expect(liveWebglCount()).toBe(0);
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    expect(await pollUntil(() => clear.mock.calls.length >= 3)).toBe(true);
  });

  it("9th auto avatar on one page uses canvas2d", async () => {
    expect(canCreateWebGL2()).toBe(true);
    const kinds: string[] = [];
    for (let i = 0; i < 9; i += 1) kinds.push((await make({ size: 64 })).renderer);
    expect(kinds.slice(0, 8)).toEqual(Array(8).fill("webgl"));
    expect(kinds[8]).toBe("canvas2d");
    expect(liveWebglCount()).toBe(8);
    avatars.splice(0).forEach((a) => a.destroy());
    expect(liveWebglCount()).toBe(0);
  });

  it("destroy removes canvas and leaves shared context state unchanged", async () => {
    const avatar = await make();
    const shared = getSharedAudioContext();
    const before = shared.state;
    const container = containers[0]!;
    avatar.destroy();
    avatar.destroy();
    expect(canvasesIn(container)).toHaveLength(0);
    expect(container.childElementCount).toBe(0);
    expect(getSharedAudioContext()).toBe(shared);
    expect(shared.state).toBe(before);
    expect(shared.state).not.toBe("closed");
  });

  it("setVisemes with PP timeline + loud oscillator keeps mouth closed pixel bright", async () => {
    // The fixture draws an open mouth at about 0.03 and its lips at 0.17.
    const OPEN_LUMA = 0.1;
    const ctx = await runningContext();
    expect(ctx.state).toBe("running");
    const avatar = await make({ audioContext: ctx, renderer: "canvas2d", size: SIZE / devicePixelRatio, behavior: QUIET });
    const canvas = canvasesIn(containers[0]!)[0]!;
    const scale = canvas.width / SIZE;
    const rig = buildRig(bundle.landmarks, SIZE);
    const open = deformRig(rig, { ...NEUTRAL_PARAMS, jawOpen: 1 }, new Float32Array(rig.vertexCount * 2));
    const lower = rig.innerLower[5] ?? 0;
    const x = ((open[UPPER_MID * 2] ?? 0) * 0.7 + (open[lower * 2] ?? 0) * 0.3) * scale;
    const y = ((open[UPPER_MID * 2 + 1] ?? 0) * 0.7 + (open[lower * 2 + 1] ?? 0) * 0.3) * scale;
    const read = (): number => luma(canvas.getContext("2d")!.getImageData(Math.round(x), Math.round(y), 1, 1).data);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 300;
    gain.gain.value = 0.8;
    osc.connect(gain);
    osc.start();
    avatar.attachAudio(gain);
    expect(await pollUntil(() => read() < OPEN_LUMA, 5000)).toBe(true);

    avatar.setVisemes([
      { t: 0, viseme: "PP" },
      { t: 60, viseme: "PP" },
    ]);
    expect(await pollUntil(() => read() > OPEN_LUMA)).toBe(true);
    const samples: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      await sleep(30);
      samples.push(read());
    }
    expect(Math.min(...samples)).toBeGreaterThan(OPEN_LUMA);
    osc.stop();
  });

  it("container scrolled offscreen stops draw calls, scrolling back resumes", async () => {
    await make({ renderer: "canvas2d" });
    const spacer = document.createElement("div");
    spacer.style.height = "10000px";
    containers.push(spacer);
    document.body.appendChild(spacer);
    const draw = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    expect(await pollUntil(() => draw.mock.calls.length > 0)).toBe(true);

    window.scrollTo(0, 5000);
    await sleep(200);
    const offscreenStart = draw.mock.calls.length;
    await sleep(250);
    expect(draw.mock.calls.length).toBe(offscreenStart);

    window.scrollTo(0, 0);
    expect(await pollUntil(() => draw.mock.calls.length > offscreenStart + 2)).toBe(true);
  });

  it("emits statechange when setState forces a new state", async () => {
    const avatar = await make();
    const seen = new Promise<unknown>((resolve) => avatar.on("statechange", resolve));
    avatar.setState("listening");
    expect(await seen).toBe("listening");
    expect(avatar.state).toBe("listening");
  });

  it("on returns an unsubscribe", async () => {
    const avatar = await make();
    const fn = vi.fn();
    const off = avatar.on("statechange", fn);
    off();
    avatar.setState("talking");
    await sleep(100);
    expect(fn).not.toHaveBeenCalled();
  });

  it("swapAvatar stacks a second canvas, fades it in, then removes the old one", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const container = containers[0]!;
    const old = canvasesIn(container)[0]!;
    const done = avatar.swapAvatar(bundle, { crossfadeMs: 200 });
    await sleep(80);
    const during = canvasesIn(container);
    expect(during).toHaveLength(2);
    expect(during[0]).toBe(old);
    await done;
    const after = canvasesIn(container);
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(old);
    expect(avatar.renderer).toBe("canvas2d");
  });

  it("a slower earlier swap cannot overwrite a newer one, resolves quietly and emits no error", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const container = containers[0]!;
    const onError = vi.fn();
    avatar.on("error", onError);
    const slowUrl = "https://slow.test/avatar.json";
    const realFetch = globalThis.fetch;
    const image = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      void fixtureTexture(SIZE).convertToBlob().then((blob) => reader.readAsDataURL(blob));
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== slowUrl) return realFetch(input, init);
      await sleep(300);
      return new Response(JSON.stringify({ ...manifest, image, landmarks: encodeLandmarks(fixtureLandmarks()) }));
    });
    const slow = avatar.swapAvatar(slowUrl, { crossfadeMs: 50 });
    await avatar.swapAvatar(bundle, { crossfadeMs: 50 });
    const shown = canvasesIn(container);
    expect(shown).toHaveLength(1);
    await expect(slow).resolves.toBeUndefined();
    expect(canvasesIn(container)[0]).toBe(shown[0]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("a swap that supersedes an in-flight fade still ends with exactly one visible layer", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const container = containers[0]!;
    const first = avatar.swapAvatar(bundle, { crossfadeMs: 400 });
    await sleep(80);
    expect(canvasesIn(container)).toHaveLength(2);
    const second = avatar.swapAvatar(bundle, { crossfadeMs: 100 });
    await Promise.all([first, second]);
    expect(canvasesIn(container)).toHaveLength(1);
  });

  it("a superseded swap whose load fails resolves without emitting error", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const onError = vi.fn();
    avatar.on("error", onError);
    const failing = avatar.swapAvatar("data:application/json,not-json");
    await avatar.swapAvatar(bundle, { crossfadeMs: 20 });
    await expect(failing).resolves.toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
  });

  it("swapAvatar load failure emits error and the old avatar keeps running", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const container = containers[0]!;
    const old = canvasesIn(container)[0]!;
    const onError = vi.fn();
    avatar.on("error", onError);
    await expect(avatar.swapAvatar("data:application/json,not-json")).rejects.toThrow();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(canvasesIn(container)).toEqual([old]);
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    expect(await pollUntil(() => clear.mock.calls.length >= 2)).toBe(true);
  });

  it("a throwing clock on one avatar emits error once, pauses it, and the other keeps rendering", async () => {
    const first = await make({ renderer: "canvas2d" });
    const second = await make({ renderer: "canvas2d" });
    const [firstCanvas, secondCanvas] = containers.map((c) => canvasesIn(c)[0]!);
    const onError = vi.fn();
    first.on("error", onError);
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    const drawsOn = (canvas: HTMLCanvasElement | undefined): number =>
      clear.mock.contexts.filter((ctx) => (ctx as CanvasRenderingContext2D).canvas === canvas).length;

    first.setVisemes([{ t: 0, viseme: "aa" }], () => {
      throw new Error("clock broke");
    });
    expect(await pollUntil(() => onError.mock.calls.length > 0)).toBe(true);
    const firstAfterError = drawsOn(firstCanvas);
    const secondAfterError = drawsOn(secondCanvas);
    await sleep(200);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ name: "AvatarError", code: "FRAME_FAILED" });
    expect((onError.mock.calls[0]?.[0] as Error).cause).toMatchObject({ message: "clock broke" });
    expect(drawsOn(firstCanvas)).toBe(firstAfterError);
    expect(drawsOn(secondCanvas)).toBeGreaterThan(secondAfterError + 3);
    expect(second.renderer).toBe("canvas2d");
  });

  it("a throwing statechange listener does not stop the frame loop", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const deferred = vi.spyOn(globalThis, "queueMicrotask").mockImplementation(() => undefined);
    avatar.on("statechange", () => {
      throw new Error("listener broke");
    });
    const later = vi.fn();
    avatar.on("statechange", later);
    avatar.setState("talking");
    expect(await pollUntil(() => later.mock.calls.length > 0)).toBe(true);
    expect(deferred).toHaveBeenCalled();
    deferred.mockRestore();
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    expect(await pollUntil(() => clear.mock.calls.length >= 3)).toBe(true);
  });

  it("rejects a missing container with an AvatarError", async () => {
    await expect(createAvatar({ container: null as unknown as HTMLElement, avatar: bundle })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });
});
