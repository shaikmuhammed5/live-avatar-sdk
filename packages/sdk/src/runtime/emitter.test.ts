import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmitter } from "./emitter";

describe("createEmitter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("delivers detail to listeners and on() returns an unsubscribe", () => {
    const events = createEmitter<"a">();
    const fn = vi.fn();
    const off = events.on("a", fn);
    events.emit("a", 1);
    off();
    events.emit("a", 2);
    expect(fn.mock.calls).toEqual([[1]]);
  });

  it("a throwing listener does not stop the others and is re-raised asynchronously", () => {
    const deferred: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (fn: () => void) => deferred.push(fn));
    const events = createEmitter<"a">();
    const boom = new Error("boom");
    events.on("a", () => {
      throw boom;
    });
    const after = vi.fn();
    events.on("a", after);

    expect(() => events.emit("a", "x")).not.toThrow();
    expect(after).toHaveBeenCalledWith("x");
    expect(deferred).toHaveLength(1);
    expect(() => deferred[0]?.()).toThrow(boom);
  });

  it("clear removes every listener", () => {
    const events = createEmitter<"a">();
    const fn = vi.fn();
    events.on("a", fn);
    events.clear();
    events.emit("a");
    expect(fn).not.toHaveBeenCalled();
  });
});
