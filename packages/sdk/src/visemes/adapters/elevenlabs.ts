import { AvatarError } from "../../core/errors.js";
import { normalizeTimeline } from "../timeline.js";
import type { VisemeEvent, VisemeId, VisemeTimeline } from "../types.js";
import { mergeConsecutive } from "./merge.js";

const DIGRAPHS: Readonly<Record<string, VisemeId>> = {
  th: "TH", sh: "CH", ch: "CH", ph: "FF", ng: "kk", oo: "ou", ee: "ih",
};

const LETTERS: Readonly<Record<string, VisemeId>> = {
  a: "aa", e: "E", i: "ih", o: "oh", u: "ou", y: "ih",
  b: "PP", m: "PP", p: "PP", f: "FF", v: "FF", d: "DD", t: "DD",
  c: "kk", g: "kk", k: "kk", q: "kk", x: "kk", j: "CH",
  s: "SS", z: "SS", l: "nn", n: "nn", r: "RR", w: "ou",
};

const lookup = (table: Readonly<Record<string, VisemeId>>, key: string): VisemeId | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export function fromElevenLabsAlignment(a: {
  characters: readonly string[];
  character_start_times_seconds: readonly number[];
}): VisemeTimeline {
  if (!Array.isArray(a?.characters) || !Array.isArray(a.character_start_times_seconds)) return normalizeTimeline([]);
  const chars = a.characters.map((c: unknown) => (typeof c === "string" ? c.toLowerCase() : ""));
  const times = a.character_start_times_seconds;
  if (chars.length !== times.length) {
    throw new AvatarError("INVALID_INPUT", "ElevenLabs alignment arrays differ in length");
  }
  const events: VisemeEvent[] = [];
  let i = 0;
  while (i < chars.length) {
    const char = chars[i]!;
    const digraph = lookup(DIGRAPHS, char + (chars[i + 1] ?? ""));
    if (digraph !== undefined) {
      events.push({ t: times[i]!, viseme: digraph });
      i += 2;
      continue;
    }
    i += 1;
    if (char === "h" || char === "") continue;
    events.push({ t: times[i - 1]!, viseme: lookup(LETTERS, char) ?? "sil" });
  }
  return normalizeTimeline(mergeConsecutive(events));
}
