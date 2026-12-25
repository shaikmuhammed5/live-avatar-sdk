import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { createAvatar, type CreateAvatarOptions, type LiveAvatar } from "./avatar";

const SIZE = 640;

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

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const canvasesIn = (el: HTMLElement): HTMLCanvasElement[] => [...el.querySelectorAll("canvas")];

function makeContainer(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  containers.push(el);
  return el;
}

async function make(opts: Partial<CreateAvatarOptions> = {}): Promise<LiveAvatar> {
  const avatar = await createAvatar({ container: makeContainer(), avatar: bundle, size: 320, ...opts });
  avatars.push(avatar);
  return avatar;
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

afterEach(() => {
  vi.restoreAllMocks();
  avatars.splice(0).forEach((a) => a.destroy());
  containers.splice(0).forEach((c) => c.remove());
});

describe("createAvatar recovery and input checks", () => {
  it("a context restore whose GPU rebuild fails still falls back to canvas2d", async () => {
    const avatar = await make({ renderer: "webgl" });
    expect(avatar.renderer).toBe("webgl");
    const glCanvas = canvasesIn(containers[0]!)[0]!;
    const fallback = vi.fn();
    avatar.on("rendererfallback", fallback);
    glCanvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    vi.spyOn(WebGL2RenderingContext.prototype, "createShader").mockReturnValue(null);
    glCanvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(await pollUntil(() => avatar.renderer === "canvas2d", 1500)).toBe(true);
    expect(fallback).toHaveBeenCalledWith({ reason: "context-lost" });
  });

  it("a context restore that succeeds cancels the fallback", async () => {
    const avatar = await make({ renderer: "webgl" });
    const glCanvas = canvasesIn(containers[0]!)[0]!;
    glCanvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    glCanvas.dispatchEvent(new Event("webglcontextrestored"));
    await sleep(800);
    expect(avatar.renderer).toBe("webgl");
  });

  it("clearVisemes drops the old clock, so a later pushVisemes is timed from its own start", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const clock = vi.fn(() => 0);
    avatar.setVisemes([{ t: 0, viseme: "aa" }], clock);
    expect(await pollUntil(() => clock.mock.calls.length > 2)).toBe(true);
    avatar.clearVisemes();
    avatar.pushVisemes([{ t: 0, viseme: "PP" }]);
    const calls = clock.mock.calls.length;
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    expect(await pollUntil(() => clear.mock.calls.length >= 5)).toBe(true);
    expect(clock.mock.calls.length).toBe(calls);
  });

  it("a swap whose layer creation throws emits error once, rejects, and keeps the old avatar", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const container = containers[0]!;
    const old = canvasesIn(container)[0]!;
    const onError = vi.fn();
    avatar.on("error", onError);
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const result = avatar.swapAvatar(bundle, { crossfadeMs: 20 });
    await expect(result).rejects.toMatchObject({ name: "AvatarError" });
    getContext.mockRestore();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBe(await result.catch((e: unknown) => e));
    expect(canvasesIn(container)).toEqual([old]);
  });

  it("a frozen avatar (failed frame) recovers after a successful swap", async () => {
    const avatar = await make({ renderer: "canvas2d" });
    const onError = vi.fn();
    avatar.on("error", onError);
    avatar.setVisemes([{ t: 0, viseme: "aa" }], () => {
      throw new Error("clock broke");
    });
    expect(await pollUntil(() => onError.mock.calls.length > 0)).toBe(true);
    avatar.clearVisemes();
    await avatar.swapAvatar(bundle, { crossfadeMs: 20 });
    const canvas = canvasesIn(containers[0]!)[0];
    const clear = vi.spyOn(CanvasRenderingContext2D.prototype, "clearRect");
    const drawsOnNew = (): number => clear.mock.contexts.filter((c) => (c as CanvasRenderingContext2D).canvas === canvas).length;
    expect(await pollUntil(() => drawsOnNew() >= 3)).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a manifest that fails parseManifest", () => ({ ...bundle, manifest: { ...manifest, landmarks: "" } }), "INVALID_MANIFEST"],
    ["landmarks of the wrong length", () => ({ ...bundle, landmarks: new Float32Array(10) }), "INVALID_MANIFEST"],
    ["landmarks that are not a Float32Array", () => ({ ...bundle, landmarks: [...bundle.landmarks] }), "INVALID_MANIFEST"],
    ["an image that is not an ImageBitmap", () => ({ ...bundle, image: {} }), "INVALID_INPUT"],
  ])("createAvatar and swapAvatar reject a hand-built bundle with %s", async (_name, build, code) => {
    const bad = build() as unknown as AvatarBundle;
    await expect(createAvatar({ container: makeContainer(), avatar: bad })).rejects.toMatchObject({ code });
    expect(canvasesIn(containers[containers.length - 1]!)).toHaveLength(0);
    const avatar = await make({ renderer: "canvas2d" });
    const onError = vi.fn();
    avatar.on("error", onError);
    await expect(avatar.swapAvatar(bad)).rejects.toMatchObject({ code });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("passes baseUrl and fetch through to loadAvatar for a manifest object with a relative image", async () => {
    const blob = await fixtureTexture(SIZE).convertToBlob({ type: "image/png" });
    const requested: string[] = [];
    const stub = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(blob);
    }) as typeof fetch;
    const avatar = await make({ avatar: { ...manifest, image: "p.png" }, baseUrl: "https://cdn.test/x/", fetch: stub, renderer: "canvas2d" });
    expect(requested).toEqual(["https://cdn.test/x/p.png"]);
    await avatar.swapAvatar({ ...manifest, image: "q.png" }, { crossfadeMs: 10 });
    expect(requested).toEqual(["https://cdn.test/x/p.png", "https://cdn.test/x/q.png"]);
  });

  it("deep-merges behavior.audio and rejects invalid tuning or nodStrength with INVALID_INPUT", async () => {
    await expect(make({ behavior: { audio: { gate: 0.3 } } })).resolves.toBeDefined();
    await expect(make({ behavior: { audio: { range: 0 } } })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(make({ behavior: { nodStrength: Number.NaN } })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

});
