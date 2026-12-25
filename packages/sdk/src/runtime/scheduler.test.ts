import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeFrame } from "./scheduler";

interface FakeRaf {
  readonly requested: () => number;
  readonly pending: () => number;
  readonly tick: (now: number) => void;
}

function installFakeRaf(): FakeRaf {
  let nextId = 0;
  let requested = 0;
  const queue = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback): number => {
    requested += 1;
    nextId += 1;
    queue.set(nextId, cb);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => {
    queue.delete(id);
  });
  return {
    requested: () => requested,
    pending: () => queue.size,
    tick(now) {
      const due = [...queue.values()];
      queue.clear();
      due.forEach((cb) => cb(now));
    },
  };
}

describe("subscribeFrame", () => {
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs one rAF loop for 3 subscribers and stops when all unsubscribe", () => {
    const calls = [vi.fn(), vi.fn(), vi.fn()];
    const unsubs = calls.map((cb) => subscribeFrame(cb));
    expect(raf.pending()).toBe(1);

    raf.tick(1000);
    raf.tick(1016);
    expect(raf.pending()).toBe(1);
    expect(raf.requested()).toBe(3);
    calls.forEach((cb) => expect(cb).toHaveBeenCalledTimes(2));

    unsubs.forEach((unsub) => unsub());
    expect(raf.pending()).toBe(0);
    raf.tick(1032);
    calls.forEach((cb) => expect(cb).toHaveBeenCalledTimes(2));
  });

  it("passes the rAF timestamp and dt in seconds, clamped to 0.1", () => {
    const cb = vi.fn();
    const unsub = subscribeFrame(cb);
    raf.tick(1000);
    raf.tick(1016);
    raf.tick(5000);
    unsub();

    expect(cb.mock.calls[0]).toEqual([1000, 0]);
    expect(cb.mock.calls[1]?.[0]).toBe(1016);
    expect(cb.mock.calls[1]?.[1]).toBeCloseTo(0.016, 6);
    expect(cb.mock.calls[2]).toEqual([5000, 0.1]);
  });

  it("never passes a negative or NaN dt", () => {
    const cb = vi.fn();
    const unsub = subscribeFrame(cb);
    raf.tick(1000);
    raf.tick(900);
    raf.tick(Number.NaN);
    unsub();

    cb.mock.calls.forEach(([, dt]) => {
      expect(Number.isNaN(dt)).toBe(false);
      expect(dt).toBeGreaterThanOrEqual(0);
      expect(dt).toBeLessThanOrEqual(0.1);
    });
  });

  it("restarts with dt 0 after the loop stopped", () => {
    const first = subscribeFrame(() => undefined);
    raf.tick(1000);
    first();
    const cb = vi.fn();
    const second = subscribeFrame(cb);
    raf.tick(3000);
    second();

    expect(cb.mock.calls[0]).toEqual([3000, 0]);
  });

  it("unsubscribing twice is harmless and other subscribers keep running", () => {
    const keep = vi.fn();
    const drop = subscribeFrame(() => undefined);
    const stay = subscribeFrame(keep);
    drop();
    drop();
    raf.tick(1000);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(raf.pending()).toBe(1);
    stay();
  });

  it("a throwing subscriber does not skip the others and is re-raised asynchronously", () => {
    const deferred: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (fn: () => void) => deferred.push(fn));
    const boom = new Error("boom");
    const unsubA = subscribeFrame(() => {
      throw boom;
    });
    const b = vi.fn();
    const unsubB = subscribeFrame(b);

    expect(() => raf.tick(1000)).not.toThrow();
    expect(b).toHaveBeenCalledTimes(1);
    expect(raf.pending()).toBe(1);
    expect(deferred).toHaveLength(1);
    expect(() => deferred[0]?.()).toThrow(boom);
    unsubA();
    unsubB();
  });

  it("a subscriber may unsubscribe itself during a frame", () => {
    const after = vi.fn();
    const unsubs: (() => void)[] = [];
    unsubs.push(subscribeFrame(() => unsubs[0]?.()));
    unsubs.push(subscribeFrame(after));
    raf.tick(1000);
    raf.tick(1016);
    expect(after).toHaveBeenCalledTimes(2);
    unsubs[1]?.();
    expect(raf.pending()).toBe(0);
  });
});
