export type ConversationState = "idle" | "listening" | "talking";

export interface ConversationClock {
  readonly state: ConversationState;
  readonly lastTalk: number;
  readonly lastListen: number;
}

export interface ConversationInput {
  readonly open: number;
  readonly micRms: number;
  readonly now: number;
  readonly forced?: ConversationState;
}

export const INITIAL_CONVERSATION: ConversationClock = Object.freeze({
  state: "idle",
  lastTalk: -Infinity,
  lastListen: -Infinity,
});

const TALK_OPEN = 0.08;
const TALK_HOLD_MS = 800;
const LISTEN_RMS = 0.012;
const LISTEN_HOLD_MS = 1600;

export function stepConversationState(s: ConversationClock, input: ConversationInput): ConversationClock {
  const { now } = input;
  const lastTalk = input.open > TALK_OPEN ? now : s.lastTalk;
  const lastListen = input.micRms > LISTEN_RMS ? now : s.lastListen;
  const computed: ConversationState =
    now - lastTalk <= TALK_HOLD_MS ? "talking" : now - lastListen <= LISTEN_HOLD_MS ? "listening" : "idle";
  return Object.freeze({ state: input.forced ?? computed, lastTalk, lastListen });
}
