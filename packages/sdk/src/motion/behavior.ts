import { DEFAULT_AUDIO_TUNING, resolveAudioTuning, type AudioFeatures, type AudioTuning } from "../audio/features.js";
import { AvatarError } from "../core/errors.js";
import type { FaceParams } from "../face/params.js";
import type { MouthParams } from "../visemes/types.js";
import { createBlink, stepBlink, type BlinkState } from "./blink.js";
import { createGaze, stepGaze, type GazeState } from "./gaze.js";
import { between, randomAt } from "./prng.js";
import { SPRING_REST, stepSpring, type SpringState } from "./spring.js";
import {
  INITIAL_CONVERSATION,
  stepConversationState,
  type ConversationClock,
  type ConversationState,
} from "./state.js";

export interface BehaviorOptions {
  readonly blink: boolean;
  readonly gaze: boolean;
  readonly nodStrength: number;
  readonly idleMotion: boolean;
  readonly seed?: number;
  readonly audio: AudioTuning;
}

export const DEFAULT_BEHAVIOR: BehaviorOptions = Object.freeze({
  blink: true,
  gaze: true,
  nodStrength: 1,
  idleMotion: true,
  audio: DEFAULT_AUDIO_TUNING,
});

/** Behavior overrides accepted by createAvatar: any subset, with `audio` deep-merged over DEFAULT_AUDIO_TUNING. */
export type BehaviorOverrides = Partial<Omit<BehaviorOptions, "audio">> & { readonly audio?: Partial<AudioTuning> };

export function resolveBehavior(overrides: BehaviorOverrides | undefined): BehaviorOptions {
  const merged = { ...DEFAULT_BEHAVIOR, ...overrides };
  if (typeof merged.nodStrength !== "number" || !Number.isFinite(merged.nodStrength)) {
    throw new AvatarError("INVALID_INPUT", "behavior.nodStrength must be a finite number");
  }
  return Object.freeze({ ...merged, audio: resolveAudioTuning(overrides?.audio) });
}

export interface BehaviorInput {
  readonly dt: number;
  readonly now: number;
  readonly speech: AudioFeatures;
  readonly micRms: number;
  readonly mouth: MouthParams;
  readonly forced?: ConversationState;
}

export interface BehaviorResult {
  readonly behavior: Behavior;
  readonly params: FaceParams;
  readonly state: ConversationState;
}

interface TiltState {
  readonly spring: SpringState;
  readonly target: number;
  readonly nextAt: number;
  readonly draws: number;
}

interface NodState {
  readonly spring: SpringState;
  readonly nextAt: number;
  readonly draws: number;
  readonly quietSince: number;
  readonly armed: boolean;
}

export interface Behavior {
  readonly opts: BehaviorOptions;
  readonly seed: number;
  readonly clock: number;
  readonly conv: ConversationClock;
  readonly blink: BlinkState;
  readonly gaze: GazeState;
  readonly tilt: TiltState;
  readonly nod: NodState;
  readonly lean: SpringState;
  readonly brow: number;
}

const MAX_DT = 0.1;
const DEG = Math.PI / 180;
const TILT_MAX = 4 * DEG;
const TILT_RANGE = 3 * DEG;
const TILT_INTERVAL_S = [2.5, 5] as const;
const TILT_SPRING = { freq: 0.45, zeta: 1 } as const;
const NOD_SPRING = { freq: 2.1, zeta: 0.55 } as const;
const LEAN_SPRING = { freq: 0.35, zeta: 1 } as const;
const LEAN_TARGET: Record<ConversationState, number> = { idle: 0, listening: 0.6, talking: 0.3 };
const NOD_IMPULSE = 1.4;
const NOD_INTERVAL_MS = [1500, 3500] as const;
const ONSET_QUIET_OPEN = 0.1;
const ONSET_QUIET_MS = 150;
const ONSET_OPEN = 0.35;
const BROW_PEAK = 0.3;
const BROW_DECAY_S = 0.4;
const NOT_SET = -1;
const GAZE_SEED_MIX = 0x9e3779b9;
const NOD_SEED_MIX = 0x85ebca6b;
const TILT_SEED_MIX = 0xc2b2ae35;

let instanceCounter = 0;

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function resolveSeed(seed: number | undefined): number {
  return seed ?? (Date.now() + Math.imul(++instanceCounter, 0x9e3779b1)) | 0;
}

function nextTiltAt(seed: number, draw: number, from: number): number {
  return from + between(TILT_INTERVAL_S[0], TILT_INTERVAL_S[1], randomAt(seed, draw));
}

export function createBehavior(opts: BehaviorOptions): Behavior {
  const seed = resolveSeed(opts.seed);
  const tiltSeed = seed ^ TILT_SEED_MIX;
  return Object.freeze({
    opts,
    seed,
    clock: 0,
    conv: INITIAL_CONVERSATION,
    blink: createBlink(seed),
    gaze: createGaze(seed ^ GAZE_SEED_MIX),
    tilt: { spring: SPRING_REST, target: 0, nextAt: nextTiltAt(tiltSeed, 0, 0), draws: 1 },
    nod: { spring: SPRING_REST, nextAt: NOT_SET, draws: 0, quietSince: NOT_SET, armed: false },
    lean: SPRING_REST,
    brow: 0,
  });
}

function stepTilt(b: Behavior, clock: number, dt: number): TiltState {
  const seed = b.seed ^ TILT_SEED_MIX;
  const { tilt } = b;
  const due = b.opts.idleMotion && clock >= tilt.nextAt;
  const target = due ? between(-TILT_RANGE, TILT_RANGE, randomAt(seed, tilt.draws)) : tilt.target;
  const nextAt = due ? nextTiltAt(seed, tilt.draws + 1, clock) : tilt.nextAt;
  const moved = stepSpring(tilt.spring, target, TILT_SPRING.freq, TILT_SPRING.zeta, dt);
  const spring = Object.freeze({ x: clamp(moved.x, -TILT_MAX, TILT_MAX), v: moved.v });
  return { spring, target, nextAt, draws: due ? tilt.draws + 2 : tilt.draws };
}

function detectNod(n: NodState, state: ConversationState, open: number, now: number, seed: number) {
  const quiet = open < ONSET_QUIET_OPEN;
  const quietSince = quiet ? (n.quietSince === NOT_SET ? now : n.quietSince) : NOT_SET;
  const armed = n.armed || (quiet && now - quietSince >= ONSET_QUIET_MS);
  const onset = armed && open > ONSET_OPEN;
  let { nextAt, draws } = n;
  let backchannel = false;
  if (state !== "listening") nextAt = NOT_SET;
  else if (nextAt === NOT_SET || now >= nextAt) {
    backchannel = nextAt !== NOT_SET;
    nextAt = now + between(NOD_INTERVAL_MS[0], NOD_INTERVAL_MS[1], randomAt(seed, draws));
    draws += 1;
  }
  return { fired: onset || backchannel, nextAt, draws, quietSince, armed: armed && !onset };
}

function stepNod(b: Behavior, state: ConversationState, input: BehaviorInput, dt: number) {
  const seed = b.seed ^ NOD_SEED_MIX;
  const strength = clamp(b.opts.nodStrength, 0, 2);
  const d = detectNod(b.nod, state, input.speech.open, input.now, seed);
  const kick = d.fired ? NOD_IMPULSE * strength : 0;
  const spring = stepSpring({ x: b.nod.spring.x, v: b.nod.spring.v + kick }, 0, NOD_SPRING.freq, NOD_SPRING.zeta, dt);
  const { fired, ...rest } = d;
  return { nod: { spring, ...rest }, fired: fired && strength > 0 };
}

function sanitizeDt(dt: number): number {
  return Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_DT) : 0;
}

export function stepBehavior(b: Behavior, input: BehaviorInput): BehaviorResult {
  const dt = sanitizeDt(input.dt);
  const { opts } = b;
  const conv = stepConversationState(b.conv, {
    open: input.speech.open,
    micRms: input.micRms,
    now: input.now,
    forced: input.forced,
  });
  const state = conv.state;
  const clock = b.clock + dt;
  const gaze = opts.gaze ? stepGaze(b.gaze, dt) : b.gaze;
  const trigger = opts.gaze && opts.blink && gaze.blinkTrigger;
  const blink = opts.blink ? stepBlink(b.blink, dt, { talking: state === "talking", trigger }) : b.blink;
  const { nod, fired } = stepNod(b, state, input, dt);
  const leanTarget = opts.idleMotion ? LEAN_TARGET[state] : 0;
  const lean = stepSpring(b.lean, leanTarget, LEAN_SPRING.freq, LEAN_SPRING.zeta, dt);
  const decayed = dt > 0 ? b.brow * Math.exp(-dt / BROW_DECAY_S) : b.brow;
  const brow = fired ? Math.max(decayed, BROW_PEAK * Math.min(1, opts.nodStrength)) : decayed;
  const tilt = stepTilt(b, clock, dt);
  const behavior: Behavior = Object.freeze({ opts, seed: b.seed, clock, conv, blink, gaze, tilt, nod, lean, brow });
  const lid = opts.blink ? blink.lid : 0;
  const params: FaceParams = Object.freeze({
    jawOpen: input.mouth.jawOpen,
    mouthWide: input.mouth.mouthWide,
    mouthRound: input.mouth.mouthRound,
    lipPress: input.mouth.lipPress,
    tongueUp: input.mouth.tongueUp,
    smile: 0,
    lidCloseR: lid,
    lidCloseL: lid,
    gazeX: opts.gaze ? gaze.x : 0,
    gazeY: opts.gaze ? gaze.y : 0,
    brow,
    headTilt: tilt.spring.x,
    headNod: nod.spring.x,
    headLean: clamp(lean.x, 0, 1),
  });
  return { behavior, params, state };
}
