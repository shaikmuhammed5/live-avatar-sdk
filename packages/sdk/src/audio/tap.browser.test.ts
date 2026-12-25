import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarError } from "../core/errors";
import { getSharedAudioContext, onFirstGestureResume } from "./context";
import { createAudioTap } from "./tap";

const contexts: AudioContext[] = [];

function newContext(): AudioContext {
  const ctx = new AudioContext();
  contexts.push(ctx);
  return ctx;
}

async function runningContext(): Promise<AudioContext> {
  const ctx = newContext();
  if (ctx.state !== "running") await ctx.resume().catch(() => undefined);
  return ctx;
}

async function suspendedContext(): Promise<AudioContext> {
  const ctx = newContext();
  if (ctx.state === "running") await ctx.suspend();
  return ctx;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function startOscillator(ctx: AudioContext, hz = 300, gainValue = 0.5): { osc: OscillatorNode; gain: GainNode } {
  const osc = ctx.createOscillator();
  osc.frequency.value = hz;
  const gain = ctx.createGain();
  gain.gain.value = gainValue;
  osc.connect(gain);
  osc.start();
  return { osc, gain };
}

async function pollUntil(read: () => boolean, maxReads = 30): Promise<boolean> {
  for (let i = 0; i < maxReads; i++) {
    await sleep(16);
    if (read()) return true;
  }
  return false;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (contexts.length > 0) await contexts.pop()!.close().catch(() => undefined);
});

describe("getSharedAudioContext", () => {
  it("returns the override when given", () => {
    const ctx = newContext();
    expect(getSharedAudioContext(ctx)).toBe(ctx);
  });

  it("returns one shared context per page when no override", () => {
    const a = getSharedAudioContext();
    const b = getSharedAudioContext();
    contexts.push(a);
    expect(a).toBe(b);
  });

  it("replaces a closed shared context with a new one", async () => {
    const first = getSharedAudioContext();
    await first.close();
    const second = getSharedAudioContext();
    contexts.push(second);
    expect(second).not.toBe(first);
    expect(second.state).not.toBe("closed");
    expect(getSharedAudioContext()).toBe(second);
  });
});

describe("onFirstGestureResume", () => {
  it("resumes a suspended context on first pointerdown and then unsubscribes", async () => {
    const ctx = await suspendedContext();
    const resume = vi.spyOn(ctx, "resume").mockResolvedValue();
    onFirstGestureResume(ctx);

    window.dispatchEvent(new Event("pointerdown"));
    await sleep(0);
    window.dispatchEvent(new Event("keydown"));
    await sleep(0);

    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("returns an unsubscribe that stops listening", async () => {
    const ctx = await suspendedContext();
    const resume = vi.spyOn(ctx, "resume").mockResolvedValue();
    const unsubscribe = onFirstGestureResume(ctx);
    unsubscribe();

    window.dispatchEvent(new Event("keydown"));
    await sleep(0);

    expect(resume).not.toHaveBeenCalled();
  });

  it("does not call resume when the context is already running", async () => {
    const ctx = await runningContext();
    if (ctx.state !== "running") return;
    const resume = vi.spyOn(ctx, "resume");
    onFirstGestureResume(ctx);

    window.dispatchEvent(new Event("pointerdown"));
    await sleep(0);

    expect(resume).not.toHaveBeenCalled();
  });
});

describe("createAudioTap", () => {
  it("attaching the same audio element to two taps does not throw", async () => {
    const ctx = await runningContext();
    const element = document.createElement("audio");
    const tapA = createAudioTap(ctx);
    const tapB = createAudioTap(ctx);

    expect(() => {
      tapA.attach(element);
      tapB.attach(element);
    }).not.toThrow();
  });

  it("creates the element source once per element and connects it to destination once", async () => {
    const ctx = await runningContext();
    const element = document.createElement("audio");
    const create = vi.spyOn(ctx, "createMediaElementSource");
    const tap = createAudioTap(ctx);

    tap.attach(element);
    tap.detach();
    tap.attach(element);

    expect(create).toHaveBeenCalledTimes(1);
  });

  it("oscillator node attached yields open > 0.3 within 30 reads", async () => {
    const ctx = await runningContext();
    expect(ctx.state).toBe("running");
    const tap = createAudioTap(ctx);
    const { gain } = startOscillator(ctx);
    tap.attach(gain);

    const opened = await pollUntil(() => tap.read().speech.open > 0.3);

    expect(opened).toBe(true);
  });

  it("stream source is not routed to destination", async () => {
    const ctx = await runningContext();
    const { gain } = startOscillator(ctx);
    const streamDestination = ctx.createMediaStreamDestination();
    gain.connect(streamDestination);
    const connect = vi.spyOn(AudioNode.prototype, "connect");
    const tap = createAudioTap(ctx);

    tap.attach(streamDestination.stream);

    const targets = connect.mock.calls.map((call) => call[0]);
    expect(targets).not.toContain(ctx.destination);
    expect(targets.length).toBeGreaterThan(0);
  });

  it("read() is zero while context suspended", async () => {
    const ctx = await suspendedContext();
    const createAnalyser = vi.spyOn(ctx, "createAnalyser");
    const tap = createAudioTap(ctx);
    const { gain } = startOscillator(ctx);
    tap.attach(gain);
    const analyser = createAnalyser.mock.results[0]!.value as AnalyserNode;
    const timeRead = vi.spyOn(analyser, "getFloatTimeDomainData");

    const result = tap.read();

    expect(result.speech).toEqual({ open: 0, width: 0, round: 0, energy: 0 });
    expect(result.micRms).toBe(0);
    expect(timeRead).not.toHaveBeenCalled();
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.speech)).toBe(true);
  });

  it("read() returns a frozen object while running", async () => {
    const ctx = await runningContext();
    const tap = createAudioTap(ctx);

    const result = tap.read();

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.speech)).toBe(true);
  });

  it("detach disconnects analysers but keeps the cached element source", async () => {
    const ctx = await runningContext();
    const createAnalyser = vi.spyOn(ctx, "createAnalyser");
    const createSource = vi.spyOn(ctx, "createMediaElementSource");
    const element = document.createElement("audio");
    const tap = createAudioTap(ctx);
    tap.attach(element);
    const analyser = createAnalyser.mock.results[0]!.value as AnalyserNode;
    const sourceNode = createSource.mock.results[0]!.value as MediaElementAudioSourceNode;
    const disconnect = vi.spyOn(sourceNode, "disconnect");

    tap.detach();

    expect(disconnect).toHaveBeenCalledWith(analyser);
    expect(disconnect).not.toHaveBeenCalledWith();
    expect(disconnect).not.toHaveBeenCalledWith(ctx.destination);
    tap.attach(element);
    expect(createSource).toHaveBeenCalledTimes(1);
  });

  it("attach replaces a previously attached source", async () => {
    const ctx = await runningContext();
    const createAnalyser = vi.spyOn(ctx, "createAnalyser");
    const tap = createAudioTap(ctx);
    const first = startOscillator(ctx).gain;
    const second = startOscillator(ctx).gain;
    const analyser = createAnalyser.mock.results[0]!.value as AnalyserNode;
    const disconnect = vi.spyOn(first, "disconnect");

    tap.attach(first);
    tap.attach(second);

    expect(disconnect).toHaveBeenCalledWith(analyser);
  });

  it("rejects an AudioNode from a different context with INVALID_INPUT", async () => {
    const ctx = await runningContext();
    const other = newContext();
    const tap = createAudioTap(ctx);

    let caught: unknown;
    try {
      tap.attach(other.createGain());
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AvatarError);
    expect((caught as AvatarError).code).toBe("INVALID_INPUT");
  });

  it("rejects a media element already connected to another AudioContext with INVALID_INPUT and the cause", async () => {
    const audio = document.createElement("audio");
    createAudioTap(newContext()).attach(audio);
    const other = createAudioTap(newContext());
    let caught: unknown;
    try {
      other.attach(audio);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AvatarError);
    expect(caught).toMatchObject({ code: "INVALID_INPUT", message: "media element is already connected to another AudioContext" });
    expect((caught as Error).cause).toBeInstanceOf(DOMException);
  });

  it("rejects an unsupported source with INVALID_INPUT", async () => {
    const ctx = await runningContext();
    const tap = createAudioTap(ctx);

    expect(() => tap.attach({} as AudioNode)).toThrow(AvatarError);
  });

  it("microphone stream yields micRms > 0", async () => {
    const ctx = await runningContext();
    const { gain } = startOscillator(ctx);
    const streamDestination = ctx.createMediaStreamDestination();
    gain.connect(streamDestination);
    const tap = createAudioTap(ctx);
    tap.attachMicrophone(streamDestination.stream);

    const heard = await pollUntil(() => tap.read().micRms > 0.05);

    expect(heard).toBe(true);
  });

  it("detach silences the microphone and speech readings", async () => {
    const ctx = await runningContext();
    const { gain } = startOscillator(ctx);
    const streamDestination = ctx.createMediaStreamDestination();
    gain.connect(streamDestination);
    const tap = createAudioTap(ctx);
    tap.attachMicrophone(streamDestination.stream);
    tap.attach(gain);
    await pollUntil(() => tap.read().micRms > 0.05);

    tap.detach();
    await sleep(100);
    const result = tap.read();

    expect(result.micRms).toBe(0);
    expect(result.speech.open).toBe(0);
  });
});
