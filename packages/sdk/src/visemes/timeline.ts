import { VISEME_TARGETS } from "./targets.js";
import type { VisemeEvent, VisemeId, VisemeTarget, VisemeTimeline } from "./types.js";

const CROSSFADE_SECONDS = 0.06;
const TAIL_SECONDS = 0.25;
/** Lips start rounding or closing this long before the next viseme, up to half way. */
export const ANTICIPATE_SECONDS = 0.05;
const ANTICIPATE_MAX = 0.5;

const isVisemeId = (value: unknown): value is VisemeId =>
  typeof value === "string" && Object.hasOwn(VISEME_TARGETS, value);

function toEvent(raw: unknown): VisemeEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { t, viseme, weight } = raw as Record<string, unknown>;
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || !isVisemeId(viseme)) return null;
  if (weight === undefined) return Object.freeze({ t, viseme });
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) return null;
  return Object.freeze({ t, viseme, weight });
}

const EMPTY: VisemeTimeline = Object.freeze([]);

/** Untrusted input: a non-array gives an empty timeline and invalid events are dropped. */
export function normalizeTimeline(events: readonly unknown[]): VisemeTimeline {
  if (!Array.isArray(events)) return EMPTY;
  const valid: VisemeEvent[] = [];
  for (const raw of events) {
    const event = toEvent(raw);
    if (event) valid.push(event);
  }
  valid.sort((a, b) => a.t - b.t);
  return Object.freeze(valid);
}

export function appendTimeline(a: VisemeTimeline, b: readonly unknown[]): VisemeTimeline {
  return Array.isArray(b) ? normalizeTimeline([...a, ...b]) : a;
}

const smoothstep = (x: number): number => {
  const k = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return k * k * (3 - 2 * k);
};

const mixTarget = (a: VisemeTarget, b: VisemeTarget, w: number): VisemeTarget => ({
  mouthWide: a.mouthWide * (1 - w) + b.mouthWide * w,
  mouthRound: a.mouthRound * (1 - w) + b.mouthRound * w,
  lipPress: a.lipPress * (1 - w) + b.lipPress * w,
  jawOpenMax: a.jawOpenMax * (1 - w) + b.jawOpenMax * w,
  tongueUp: a.tongueUp * (1 - w) + b.tongueUp * w,
});

const eventTarget = (event: VisemeEvent): VisemeTarget =>
  event.weight === undefined || event.weight === 1
    ? VISEME_TARGETS[event.viseme]
    : mixTarget(VISEME_TARGETS.sil, VISEME_TARGETS[event.viseme], event.weight);

function lastIndexAtOrBefore(tl: VisemeTimeline, t: number): number {
  let lo = 0;
  let hi = tl.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tl[mid]!.t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

const leanToward = (target: VisemeTarget, upcoming: VisemeTarget, w: number): VisemeTarget => ({
  ...target,
  mouthRound: target.mouthRound * (1 - w) + upcoming.mouthRound * w,
  lipPress: target.lipPress * (1 - w) + upcoming.lipPress * w,
});

function anticipate(target: VisemeTarget, next: VisemeEvent | undefined, t: number): VisemeTarget {
  if (!next) return target;
  const lead = next.t - t;
  if (lead <= 0 || lead >= ANTICIPATE_SECONDS) return target;
  return leanToward(target, eventTarget(next), smoothstep(1 - lead / ANTICIPATE_SECONDS) * ANTICIPATE_MAX);
}

const INACTIVE = Object.freeze({ target: VISEME_TARGETS.sil, active: false });

export function sampleTimeline(
  tl: VisemeTimeline,
  t: number,
): { readonly target: VisemeTarget; readonly active: boolean } {
  const i = lastIndexAtOrBefore(tl, t);
  if (i < 0 || t > tl[tl.length - 1]!.t + TAIL_SECONDS) return INACTIVE;
  const current = tl[i]!;
  const currentTarget = eventTarget(current);
  // The crossfade starts where the anticipation left off, so the lips do not snap back at the boundary.
  const previous = i > 0 ? leanToward(eventTarget(tl[i - 1]!), currentTarget, ANTICIPATE_MAX) : VISEME_TARGETS.sil;
  const w = smoothstep((t - current.t) / CROSSFADE_SECONDS);
  const target = anticipate(mixTarget(previous, currentTarget, w), tl[i + 1], t);
  return { target, active: true };
}
