import { describe, expect, it } from "vitest";
import { INITIAL_CONVERSATION, stepConversationState } from "./state";

const quiet = { open: 0, micRms: 0 };

describe("stepConversationState", () => {
  it("is talking for 800 ms after open drops, then idle", () => {
    let s = stepConversationState(INITIAL_CONVERSATION, { open: 0.2, micRms: 0, now: 0 });
    expect(s.state).toBe("talking");
    s = stepConversationState(s, { ...quiet, now: 800 });
    expect(s.state).toBe("talking");
    s = stepConversationState(s, { ...quiet, now: 801 });
    expect(s.state).toBe("idle");
  });

  it("starts idle", () => {
    expect(stepConversationState(INITIAL_CONVERSATION, { ...quiet, now: 0 }).state).toBe("idle");
  });

  it("is listening for 1600 ms after mic activity", () => {
    let s = stepConversationState(INITIAL_CONVERSATION, { open: 0, micRms: 0.02, now: 0 });
    expect(s.state).toBe("listening");
    s = stepConversationState(s, { ...quiet, now: 1600 });
    expect(s.state).toBe("listening");
    s = stepConversationState(s, { ...quiet, now: 1601 });
    expect(s.state).toBe("idle");
  });

  it("ignores values at or below the thresholds", () => {
    const s = stepConversationState(INITIAL_CONVERSATION, { open: 0.08, micRms: 0.012, now: 0 });
    expect(s.state).toBe("idle");
  });

  it("lets talking beat listening", () => {
    const s = stepConversationState(INITIAL_CONVERSATION, { open: 0.3, micRms: 0.05, now: 100 });
    expect(s.state).toBe("talking");
  });

  it("falls back to listening once the talking hold ends", () => {
    let s = stepConversationState(INITIAL_CONVERSATION, { open: 0.3, micRms: 0.05, now: 0 });
    s = stepConversationState(s, { open: 0, micRms: 0.05, now: 900 });
    expect(s.state).toBe("listening");
  });

  it("lets forced override the computed state", () => {
    const s = stepConversationState(INITIAL_CONVERSATION, { open: 0.5, micRms: 0, now: 0, forced: "idle" });
    expect(s.state).toBe("idle");
    const f = stepConversationState(INITIAL_CONVERSATION, { ...quiet, now: 0, forced: "talking" });
    expect(f.state).toBe("talking");
  });

  it("does not mutate its input", () => {
    const frozen = Object.freeze({ ...INITIAL_CONVERSATION });
    expect(() => stepConversationState(frozen, { open: 0.5, micRms: 0.5, now: 10 })).not.toThrow();
  });
});
