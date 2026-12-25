import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks } from "../testing/fixture";
import type { LiveAvatar as Runtime } from "../runtime/avatar";
import { LiveAvatarElement } from "./index";

interface Spied {
  readonly opts: { readonly renderer?: string; readonly size?: number; readonly avatar: unknown; readonly avatarBase?: string };
  readonly swap: ReturnType<typeof vi.fn>;
  readonly destroy: ReturnType<typeof vi.fn>;
  readonly calls: Record<"attachAudio" | "attachMicrophone" | "setVisemes" | "pushVisemes" | "clearVisemes", ReturnType<typeof vi.fn>>;
}

const created = vi.hoisted(() => [] as Spied[]);

vi.mock("../runtime/avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/avatar")>();
  return {
    ...actual,
    createAvatar: async (opts: Parameters<typeof actual.createAvatar>[0]) => {
      const real = await actual.createAvatar(opts);
      const swap = vi.fn(real.swapAvatar);
      const destroy = vi.fn(real.destroy);
      const calls = {
        attachAudio: vi.fn(),
        attachMicrophone: vi.fn(),
        setVisemes: vi.fn(),
        pushVisemes: vi.fn(),
        clearVisemes: vi.fn(),
      };
      created.push({ opts, swap, destroy, calls });
      return { ...real, ...calls, swapAvatar: swap, destroy } as Runtime;
    },
  };
});

const SIZE = 640;
const els: LiveAvatarElement[] = [];
let srcA = "";
let srcB = "";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const canvases = (el: LiveAvatarElement): HTMLCanvasElement[] => [...(el.shadowRoot?.querySelectorAll("canvas") ?? [])];

async function waitFor(check: () => boolean, maxMs = 3000): Promise<void> {
  const end = performance.now() + maxMs;
  while (performance.now() < end && !check()) await sleep(16);
  expect(check()).toBe(true);
}

async function pngDataUrl(): Promise<string> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#336699";
  ctx.fillRect(0, 0, SIZE, SIZE);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

const manifestUrl = (name: string, image: string): string =>
  `data:application/json,${encodeURIComponent(
    JSON.stringify({
      format: "live-avatar",
      version: 1,
      name,
      image,
      size: SIZE,
      style: "photo",
      landmarks: encodeLandmarks(fixtureLandmarks()),
      colors: { lip: "#b04a5a", eye: "#2a1c14" },
      teethVisible: false,
    }),
  )}`;

function make(attrs: Record<string, string> = {}): LiveAvatarElement {
  const el = document.createElement("live-avatar") as LiveAvatarElement;
  Object.entries({ renderer: "canvas2d", size: "200", ...attrs }).forEach(([k, v]) => el.setAttribute(k, v));
  els.push(el);
  return el;
}

beforeAll(async () => {
  const image = await pngDataUrl();
  srcA = manifestUrl("A", image);
  srcB = manifestUrl("B", image);
});

afterEach(() => {
  els.splice(0).forEach((el) => el.remove());
  created.splice(0);
  vi.restoreAllMocks();
});

describe("<live-avatar>", () => {
  it("is registered and renders into a shadow root once connected with a src", async () => {
    expect(customElements.get("live-avatar")).toBe(LiveAvatarElement);
    const el = make({ src: srcA });
    const ready = vi.fn();
    el.addEventListener("ready", ready);
    document.body.appendChild(el);
    expect(el.avatar).toBeNull();
    await waitFor(() => el.avatar !== null);
    await waitFor(() => ready.mock.calls.length === 1);
    expect(canvases(el)).toHaveLength(1);
    const event = ready.mock.calls[0]?.[0] as CustomEvent;
    expect(event).toBeInstanceOf(CustomEvent);
    expect(event.bubbles).toBe(false);
    expect(event.composed).toBe(false);
    expect(getComputedStyle(el).display).toBe("inline-block");
  });

  it("swaps when src changes and does not recreate", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    el.setAttribute("src", srcB);
    await waitFor(() => created[0]?.swap.mock.calls.length === 1);
    expect(created[0]?.swap.mock.calls[0]?.[0]).toBe(srcB);
    expect(created).toHaveLength(1);
    await waitFor(() => canvases(el).length === 1);
  });

  it("src A (slow) then B ends showing B", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    const slowSrc = manifestUrl("slow", await pngDataUrl());
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) === slowSrc) await sleep(300);
      return realFetch(input, init);
    });
    const onError = vi.fn();
    el.addEventListener("error", onError);
    el.setAttribute("src", slowSrc);
    el.setAttribute("src", srcB);
    const swaps = created[0]?.swap.mock.results.map((r) => r.value as Promise<void>) ?? [];
    expect(swaps).toHaveLength(2);
    await swaps[1];
    const shown = canvases(el);
    expect(shown).toHaveLength(1);
    await swaps[0];
    expect(canvases(el)[0]).toBe(shown[0]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("destroys on removal", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    el.remove();
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(el.avatar).toBeNull();
    expect(canvases(el)).toHaveLength(0);
  });

  it("works again after being moved within the DOM", async () => {
    const holder = document.createElement("div");
    document.body.appendChild(holder);
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    holder.appendChild(el);
    await waitFor(() => created.length === 2 && el.avatar !== null);
    await sleep(50);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(canvases(el)).toHaveLength(1);
    holder.remove();
  });

  it("does not leak a runtime when removed before creation resolves", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    el.remove();
    await waitFor(() => created.length === 1);
    await waitFor(() => created[0]?.destroy.mock.calls.length === 1);
    expect(el.avatar).toBeNull();
  });

  it("recreates on renderer or size change and replays attachments", async () => {
    const el = make({ src: srcA });
    const stream = {} as MediaStream;
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    el.attachMicrophone(stream);
    expect(created[0]?.calls.attachMicrophone).toHaveBeenCalledWith(stream);
    el.setAttribute("renderer", "webgl");
    await waitFor(() => created.length === 2 && el.avatar !== null);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[1]?.opts.renderer).toBe("webgl");
    expect(created[1]?.calls.attachMicrophone).toHaveBeenCalledWith(stream);
    el.setAttribute("size", "96");
    await waitFor(() => created.length === 3 && el.avatar !== null);
    expect(created[2]?.opts.size).toBe(96);
    await sleep(50);
    expect(canvases(el)).toHaveLength(1);
  });

  it("forwards the runtime methods", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    const clock = (): number => 0;
    const audio = document.createElement("audio");
    el.attachAudio(audio);
    el.setVisemes([{ t: 0, viseme: "aa" }], clock);
    el.pushVisemes([{ t: 1, viseme: "PP" }]);
    el.clearVisemes();
    const calls = created[0]?.calls;
    expect(calls?.attachAudio).toHaveBeenCalledWith(audio);
    expect(calls?.setVisemes).toHaveBeenCalledWith([{ t: 0, viseme: "aa" }], clock);
    expect(calls?.pushVisemes).toHaveBeenCalledWith([{ t: 1, viseme: "PP" }]);
    expect(calls?.clearVisemes).toHaveBeenCalledTimes(1);
  });

  it("dispatches an error event for an unloadable src", async () => {
    const el = make({ src: "data:application/json,not-json" });
    const onError = vi.fn();
    el.addEventListener("error", onError);
    document.body.appendChild(el);
    await waitFor(() => onError.mock.calls.length === 1);
    expect((onError.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({ name: "AvatarError", code: "INVALID_MANIFEST" });
    expect(el.avatar).toBeNull();
  });

  it("creates once a src is set after connecting", async () => {
    const el = make();
    document.body.appendChild(el);
    await sleep(50);
    expect(created).toHaveLength(0);
    el.setAttribute("src", srcA);
    await waitFor(() => el.avatar !== null);
  });

  it("forwards statechange events with the payload as detail", async () => {
    const el = make({ src: srcA });
    document.body.appendChild(el);
    await waitFor(() => el.avatar !== null);
    const seen = new Promise<unknown>((resolve) => el.addEventListener("statechange", (e) => resolve((e as CustomEvent).detail)));
    el.avatar?.setState("listening");
    expect(await seen).toBe("listening");
  });

  describe("avatar ids", () => {
    function stubFetch(): string[] {
      const requested: string[] = [];
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        requested.push(url);
        if (!url.endsWith("/avatar.json")) return realFetch(input, init);
        return realFetch(srcA, init);
      });
      return requested;
    }

    const pageUrl = (path: string): string => new URL(path, location.href).href;

    it("loads an id src from avatar-base", async () => {
      const requested = stubFetch();
      const el = make({ src: "af-m-1", "avatar-base": "/p/" });
      document.body.appendChild(el);
      await waitFor(() => el.avatar !== null);
      expect(requested[0]).toBe(pageUrl("/p/realistic/af-m-1/avatar.json"));
      expect(created[0]?.opts.avatarBase).toBe("/p/");
    });

    it("swaps when an id src changes and recreates when avatar-base changes", async () => {
      const requested = stubFetch();
      const el = make({ src: "af-m-1", "avatar-base": "/p/" });
      document.body.appendChild(el);
      await waitFor(() => el.avatar !== null);
      el.setAttribute("src", "af-m-2");
      await waitFor(() => created[0]?.swap.mock.calls.length === 1);
      expect(created[0]?.swap.mock.calls[0]?.[0]).toBe("af-m-2");
      await waitFor(() => requested.includes(pageUrl("/p/realistic/af-m-2/avatar.json")));
      el.setAttribute("avatar-base", "/q/");
      await waitFor(() => created.length === 2 && el.avatar !== null);
      expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
      expect(created[1]?.opts.avatarBase).toBe("/q/");
      expect(requested).toContain(pageUrl("/q/realistic/af-m-2/avatar.json"));
    });

    it("treats an empty avatar-base as absent and loads from the CDN", async () => {
      const requested = stubFetch();
      const el = make({ src: "af-m-1", "avatar-base": "  " });
      document.body.appendChild(el);
      await waitFor(() => el.avatar !== null);
      expect(requested[0]).toBe("https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/realistic/af-m-1/avatar.json");
      expect(created[0]?.opts.avatarBase).toBeUndefined();
    });

    it("dispatches INVALID_INPUT for an unknown id", async () => {
      const el = make({ src: "af-m-99" });
      const onError = vi.fn();
      el.addEventListener("error", onError);
      document.body.appendChild(el);
      await waitFor(() => onError.mock.calls.length === 1);
      expect((onError.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({ code: "INVALID_INPUT" });
    });
  });
});
