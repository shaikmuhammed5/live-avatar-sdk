import { StrictMode, act, createRef, useRef, type ReactElement, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AvatarBundle, AvatarManifest } from "../core/bundle";
import { AvatarError } from "../core/errors";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import type { LiveAvatar as Runtime } from "../runtime/avatar";
import type { VisemeTimeline } from "../visemes/types";
import { LiveAvatar, useLiveAvatar } from "./index";

interface Spied {
  readonly swap: ReturnType<typeof vi.fn>;
  readonly destroy: ReturnType<typeof vi.fn>;
  readonly attachAudio: ReturnType<typeof vi.fn>;
  readonly attachMicrophone: ReturnType<typeof vi.fn>;
  readonly setVisemes: ReturnType<typeof vi.fn>;
  readonly clearVisemes: ReturnType<typeof vi.fn>;
  readonly runtime: Runtime;
}

const created = vi.hoisted(() => [] as Spied[]);
const control = vi.hoisted(() => ({ fail: null as unknown }));

vi.mock("../runtime/avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/avatar")>();
  return {
    ...actual,
    createAvatar: async (opts: Parameters<typeof actual.createAvatar>[0]) => {
      if (control.fail) throw control.fail;
      const real = await actual.createAvatar(opts);
      const swap = vi.fn(real.swapAvatar);
      const destroy = vi.fn(real.destroy);
      const attachAudio = vi.fn();
      const attachMicrophone = vi.fn();
      const setVisemes = vi.fn();
      const clearVisemes = vi.fn();
      const runtime = { ...real, swapAvatar: swap, destroy, attachAudio, attachMicrophone, setVisemes, clearVisemes } as Runtime;
      created.push({ swap, destroy, attachAudio, attachMicrophone, setVisemes, clearVisemes, runtime });
      return runtime;
    },
  };
});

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

let bundleA: AvatarBundle;
let bundleB: AvatarBundle;
const roots: Root[] = [];
const hosts: HTMLElement[] = [];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const canvases = (el: HTMLElement): HTMLCanvasElement[] => [...el.querySelectorAll("canvas")];

async function waitFor(check: () => boolean, maxMs = 3000): Promise<void> {
  const end = performance.now() + maxMs;
  while (performance.now() < end && !check()) await act(async () => sleep(16));
  expect(check()).toBe(true);
}

async function mount(ui: ReactElement): Promise<{ host: HTMLElement; root: Root }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(ui));
  return { host, root };
}

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });

const render = (root: Root, ui: ReactElement): Promise<void> => act(async () => root.render(ui));

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const make = async (): Promise<AvatarBundle> =>
    Object.freeze({ manifest, landmarks: fixtureLandmarks(), image: await createImageBitmap(fixtureTexture(SIZE)) });
  bundleA = await make();
  bundleB = await make();
});

afterEach(async () => {
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  hosts.splice(0).forEach((h) => h.remove());
  created.splice(0);
  control.fail = null;
  vi.restoreAllMocks();
});

describe("<LiveAvatar>", () => {
  it("mounts a canvas and calls onReady with the runtime avatar", async () => {
    const onReady = vi.fn();
    const { host } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" onReady={onReady} className="holder" />);
    await waitFor(() => onReady.mock.calls.length === 1);
    expect(canvases(host)).toHaveLength(1);
    expect(onReady.mock.calls[0]?.[0]).toBe(created[0]?.runtime);
    expect(host.firstElementChild?.className).toBe("holder");
  });

  it("swaps on a new avatar reference without remounting, and ignores re-renders with the same reference", async () => {
    const onReady = vi.fn();
    const { host, root } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" onReady={onReady} />);
    await waitFor(() => onReady.mock.calls.length === 1);
    await render(root, <LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" onReady={onReady} className="x" />);
    expect(created[0]?.swap).not.toHaveBeenCalled();
    await render(root, <LiveAvatar avatar={bundleB} size={200} renderer="canvas2d" onReady={onReady} />);
    await waitFor(() => created[0]?.swap.mock.calls.length === 1);
    expect(created[0]?.swap.mock.calls[0]?.[0]).toBe(bundleB);
    expect(created).toHaveLength(1);
    expect(created[0]?.destroy).not.toHaveBeenCalled();
    await waitFor(() => canvases(host).length === 1);
  });

  it("compares string sources by value", async () => {
    const { root } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" />);
    await waitFor(() => created.length === 1);
    const failing = "data:application/json,not-json";
    await render(root, <LiveAvatar avatar={failing} size={200} renderer="canvas2d" />);
    await waitFor(() => created[0]?.swap.mock.calls.length === 1);
    await render(root, <LiveAvatar avatar={`${failing}`} size={200} renderer="canvas2d" />);
    await sleep(50);
    expect(created[0]?.swap).toHaveBeenCalledTimes(1);
  });

  it("an avatar change while a previous swap is pending ends showing the newer bundle", async () => {
    const { host, root } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" />);
    await waitFor(() => created.length === 1);
    const slowSrc = "https://slow.test/avatar.json";
    const image = await blobToDataUrl(await fixtureTexture(SIZE).convertToBlob());
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== slowSrc) return realFetch(input, init);
      await sleep(300);
      return new Response(JSON.stringify({ ...manifest, image, landmarks: encodeLandmarks(fixtureLandmarks()) }));
    });
    await render(root, <LiveAvatar avatar={slowSrc} size={200} renderer="canvas2d" />);
    await render(root, <LiveAvatar avatar={bundleB} size={200} renderer="canvas2d" />);
    await waitFor(() => created[0]?.swap.mock.calls.length === 2);
    expect(created[0]?.swap.mock.calls[1]?.[0]).toBe(bundleB);
    const swaps = created[0]?.swap.mock.results.map((r) => r.value as Promise<void>) ?? [];
    await act(async () => swaps[1]);
    const shown = canvases(host);
    expect(shown).toHaveLength(1);
    await act(async () => swaps[0]);
    expect(canvases(host)[0]).toBe(shown[0]);
  });

  it("unmount calls destroy and removes the canvas", async () => {
    const { host, root } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" />);
    await waitFor(() => canvases(host).length === 1);
    await act(async () => root.unmount());
    roots.splice(0);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(canvases(host)).toHaveLength(0);
  });

  it("StrictMode double-mount leaves exactly one canvas", async () => {
    const { host } = await mount(
      <StrictMode>
        <LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" />
      </StrictMode>,
    );
    await waitFor(() => created.length >= 2);
    await act(async () => sleep(100));
    expect(canvases(host)).toHaveLength(1);
    expect(created.filter((c) => c.destroy.mock.calls.length === 0)).toHaveLength(1);
  });

  it("recreates the avatar when renderer or size changes", async () => {
    const { host, root } = await mount(<LiveAvatar avatar={bundleA} size={200} renderer="canvas2d" />);
    await waitFor(() => created.length === 1);
    await render(root, <LiveAvatar avatar={bundleA} size={200} renderer="webgl" />);
    await waitFor(() => created.length === 2);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    await render(root, <LiveAvatar avatar={bundleA} size={128} renderer="webgl" />);
    await waitFor(() => created.length === 3);
    await act(async () => sleep(50));
    expect(canvases(host)).toHaveLength(1);
    expect(canvases(host)[0]?.style.width).toBe("128px");
  });

  it("forwards audio, mic and visemes (and re-applies them to a recreated avatar)", async () => {
    const audio = createRef<HTMLMediaElement>() as RefObject<HTMLMediaElement | null>;
    const stream = {} as MediaStream;
    const visemes = Object.freeze([{ t: 0, viseme: "aa" as const }]);
    const clock = (): number => 1;
    const tree = (renderer: "canvas2d" | "webgl", v: VisemeTimeline = visemes): ReactElement => (
      <>
        <audio ref={audio as RefObject<HTMLAudioElement>} />
        <LiveAvatar avatar={bundleA} size={100} renderer={renderer} audio={audio} mic={stream} visemes={v} clock={clock} />
      </>
    );
    const { root } = await mount(tree("canvas2d"));
    await waitFor(() => created[0]?.setVisemes.mock.calls.length === 1);
    expect(created[0]?.attachAudio).toHaveBeenCalledWith(audio.current);
    expect(created[0]?.attachMicrophone).toHaveBeenCalledWith(stream);
    expect(created[0]?.setVisemes).toHaveBeenCalledWith(visemes, clock);
    const next = Object.freeze([{ t: 5, viseme: "PP" as const }]);
    await render(root, tree("canvas2d", next));
    expect(created[0]?.setVisemes).toHaveBeenLastCalledWith(next, clock);
    await render(root, tree("webgl", next));
    await waitFor(() => created[1]?.setVisemes.mock.calls.length === 1);
    expect(created[1]?.attachMicrophone).toHaveBeenCalledWith(stream);
  });

  it("clears visemes on the avatar when the visemes prop goes from a timeline to nullish", async () => {
    const visemes = Object.freeze([{ t: 0, viseme: "aa" as const }]);
    const tree = (v?: VisemeTimeline): ReactElement => <LiveAvatar avatar={bundleA} size={100} renderer="canvas2d" visemes={v} />;
    const { root } = await mount(tree(visemes));
    await waitFor(() => created[0]?.setVisemes.mock.calls.length === 1);
    expect(created[0]?.clearVisemes).not.toHaveBeenCalled();
    await render(root, tree(undefined));
    expect(created[0]?.clearVisemes).toHaveBeenCalledTimes(1);
    await render(root, tree(undefined));
    expect(created[0]?.clearVisemes).toHaveBeenCalledTimes(1);
  });

  it.each(["attachAudio", "attachMicrophone", "setVisemes"] as const)(
    "routes a throwing %s to onError instead of crashing the tree",
    async (method) => {
      const onError = vi.fn();
      const audio = document.createElement("audio");
      const failing = new AvatarError("INVALID_INPUT", `${method} failed`);
      const { host, root } = await mount(<LiveAvatar avatar={bundleA} size={100} renderer="canvas2d" onError={onError} />);
      await waitFor(() => created.length === 1);
      created[0]![method].mockImplementation(() => {
        throw failing;
      });
      const props = { audio: { current: audio }, mic: {} as MediaStream, visemes: Object.freeze([{ t: 0, viseme: "aa" as const }]) };
      await render(root, <LiveAvatar avatar={bundleA} size={100} renderer="canvas2d" onError={onError} {...props} />);
      await waitFor(() => onError.mock.calls.length === 1);
      expect(onError.mock.calls[0]?.[0]).toBe(failing);
      expect(canvases(host)).toHaveLength(1);
    },
  );

  it("swaps between avatar ids without recreating, and recreates when avatarBase changes", async () => {
    const image = await blobToDataUrl(await fixtureTexture(SIZE).convertToBlob());
    const body = JSON.stringify({ ...manifest, image });
    const requested: string[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/avatar.json")) return realFetch(input, init);
      requested.push(String(input));
      return new Response(body);
    });
    const page = (path: string): string => new URL(path, location.href).href;
    const tree = (avatar: string, avatarBase: string): ReactElement => (
      <LiveAvatar avatar={avatar} avatarBase={avatarBase} size={100} renderer="canvas2d" />
    );
    const { root } = await mount(tree("sa-f-1", "/p/"));
    await waitFor(() => created.length === 1);
    expect(requested).toEqual([page("/p/realistic/sa-f-1/avatar.json")]);
    await render(root, tree("sa-f-2", "/p/"));
    await waitFor(() => created[0]?.swap.mock.calls.length === 1);
    expect(created[0]?.swap.mock.calls[0]?.[0]).toBe("sa-f-2");
    expect(created).toHaveLength(1);
    await waitFor(() => requested.includes(page("/p/realistic/sa-f-2/avatar.json")));
    await render(root, tree("sa-f-2", "/q/"));
    await waitFor(() => created.length === 2);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(requested).toContain(page("/q/realistic/sa-f-2/avatar.json"));
  });

  it("reports a failed load to onError", async () => {
    const onError = vi.fn();
    await mount(<LiveAvatar avatar="data:application/json,not-json" size={100} onError={onError} />);
    await waitFor(() => onError.mock.calls.length === 1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(AvatarError);
  });
});

describe("useLiveAvatar", () => {
  function Probe({ avatar }: { avatar: AvatarBundle | string }): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const { avatar: handle, error } = useLiveAvatar(ref, { avatar, size: 100, renderer: "canvas2d" });
    return (
      <div>
        <div ref={ref} />
        <output data-testid="state">{error ? error.code : handle ? "ready" : "pending"}</output>
      </div>
    );
  }

  it("returns the avatar once created, then the error for a failing source", async () => {
    const { host, root } = await mount(<Probe avatar={bundleA} />);
    const state = (): string | undefined => host.querySelector("output")?.textContent ?? undefined;
    await waitFor(() => state() === "ready");
    await render(root, <Probe avatar="data:application/json,not-json" />);
    await waitFor(() => state() === "INVALID_MANIFEST");
  });

  it("clears a stale error once a later swap succeeds", async () => {
    const { host, root } = await mount(<Probe avatar={bundleA} />);
    const state = (): string | undefined => host.querySelector("output")?.textContent ?? undefined;
    await waitFor(() => state() === "ready");
    await render(root, <Probe avatar="data:application/json,not-json" />);
    await waitFor(() => state() === "INVALID_MANIFEST");
    await render(root, <Probe avatar={bundleB} />);
    await waitFor(() => state() === "ready");
  });

  it("maps a non-AvatarError creation failure to CREATE_FAILED with the cause", async () => {
    const cause = new TypeError("boom");
    control.fail = cause;
    const { host } = await mount(<Probe avatar={bundleA} />);
    await waitFor(() => host.querySelector("output")?.textContent === "CREATE_FAILED");
  });
});
