import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupLipTest, type LipTestUi } from "./lip-test";

// Web Audio does not exist under node; the sample voice itself is covered by lip-sample.test.ts.
const sampleStream = { kind: "sample" };
vi.mock("./lip-synth", () => ({
  playSample: () => ({ stream: sampleStream, done: new Promise<void>(() => undefined), stop: () => undefined }),
}));

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(cause: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeElement {
  textContent = "";
  disabled = false;
  value = "";
  files: readonly File[] | null = null;
  readonly #attrs = new Map<string, string>();
  readonly #handlers = new Map<string, (() => void)[]>();

  addEventListener(type: string, fn: () => void): void {
    this.#handlers.set(type, [...(this.#handlers.get(type) ?? []), fn]);
  }
  setAttribute(name: string, value: string): void {
    this.#attrs.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.#attrs.get(name) ?? null;
  }
  fire(type: string): void {
    this.#handlers.get(type)?.forEach((fn) => fn());
  }
}

class FakePlayer extends FakeElement {
  src = "";
  pending = deferred<void>();
  play = (): Promise<void> => this.pending.promise;
  pause = vi.fn();
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

function setup() {
  const player = new FakePlayer();
  const mic = deferred<{ getTracks(): { stop(): void }[] }>();
  vi.stubGlobal("AudioContext", function AudioContext() {
    return { resume: () => Promise.resolve() };
  });
  vi.stubGlobal("Audio", function Audio() {
    return player;
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => mic.promise } });
  const attachAudio = vi.fn();
  const ui = {
    target: { attachAudio },
    sample: new FakeElement(),
    mic: new FakeElement(),
    file: new FakeElement(),
    stop: new FakeElement(),
    status: new FakeElement(),
  };
  setupLipTest(ui as unknown as LipTestUi);
  const track = { stop: vi.fn() };
  const micStream = { getTracks: () => [track] };
  return { ui, player, mic, micStream, track, attachAudio };
}

describe("lip-sync test controls", () => {
  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:clip");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("drops a microphone that is granted after another source took over", async () => {
    const { ui, mic, micStream, track, attachAudio } = setup();

    ui.mic.fire("click");
    ui.sample.fire("click");
    mic.resolve(micStream);
    await flush();

    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(attachAudio).not.toHaveBeenCalledWith(micStream);
    expect(ui.sample.getAttribute("aria-pressed")).toBe("true");
    expect(ui.mic.getAttribute("aria-pressed")).toBe("false");
    expect(ui.stop.disabled).toBe(false);
  });

  it("does not start the microphone when Stop was pressed while the prompt was open", async () => {
    const { ui, mic, micStream, track, attachAudio } = setup();

    ui.mic.fire("click");
    ui.stop.fire("click");
    mic.resolve(micStream);
    await flush();

    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(attachAudio).not.toHaveBeenCalled();
    expect(ui.stop.disabled).toBe(true);
  });

  it("ignores the aborted play() of a clip that another source replaced", async () => {
    const { ui, player } = setup();
    ui.file.files = [new File(["x"], "clip.wav")];

    ui.file.fire("change");
    ui.sample.fire("click");
    player.pending.reject(new DOMException("interrupted by pause()", "AbortError"));
    await flush();

    expect(ui.status.textContent).toContain("sample phrase");
    expect(ui.sample.getAttribute("aria-pressed")).toBe("true");
    expect(ui.stop.disabled).toBe(false);
  });

  it("releases a clip that cannot be played", async () => {
    const { ui, player } = setup();
    ui.file.files = [new File(["x"], "notes.txt")];

    ui.file.fire("change");
    player.pending.reject(new DOMException("no decoder", "NotSupportedError"));
    await flush();

    expect(ui.status.textContent).toBe("That file could not be played.");
    expect(ui.stop.disabled).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:clip");
  });
});
