import { normalizeTimeline } from "../timeline.js";
import type { VisemeId, VisemeTimeline } from "../types.js";
import { mergeConsecutive } from "./merge.js";

const group = (viseme: VisemeId, symbols: string): ReadonlyArray<readonly [string, VisemeId]> =>
  symbols.split(" ").map((symbol) => [symbol, viseme] as const);

const table = (groups: ReadonlyArray<ReadonlyArray<readonly [string, VisemeId]>>): ReadonlyMap<string, VisemeId> =>
  new Map(groups.flat());

const ARPABET = table([
  group("aa", "AA AE AH AY AW"),
  group("E", "EH EY"),
  group("ih", "IH IY Y"),
  group("oh", "AO OW OY"),
  group("ou", "UH UW W"),
  group("RR", "ER R"),
  group("PP", "P B M"),
  group("FF", "F V"),
  group("TH", "TH DH"),
  group("DD", "T D"),
  group("kk", "K G NG HH"),
  group("CH", "CH JH SH ZH"),
  group("SS", "S Z"),
  group("nn", "N L"),
]);

const IPA = table([
  group("aa", "ɑ æ ʌ ə a aɪ aʊ"),
  group("E", "ɛ e eɪ"),
  group("ih", "ɪ i j"),
  group("oh", "ɔ o oʊ ɔɪ"),
  group("ou", "ʊ u w"),
  group("RR", "ɝ ɚ ɹ r"),
  group("PP", "p b m"),
  group("FF", "f v"),
  group("TH", "θ ð"),
  group("DD", "t d"),
  group("kk", "k g ŋ h"),
  group("CH", "tʃ dʒ ʃ ʒ"),
  group("SS", "s z"),
  group("nn", "n l"),
]);

const normalizeArpabet = (symbol: string): string => symbol.toUpperCase().replace(/\d+$/, "");
const normalizeIpa = (symbol: string): string => symbol.replace(/[ːˈˌ]/g, "");

export function fromPhonemes(
  phonemes: readonly { phoneme: string; start: number }[],
  alphabet: "arpabet" | "ipa",
): VisemeTimeline {
  const lookup = alphabet === "arpabet" ? ARPABET : IPA;
  const normalize = alphabet === "arpabet" ? normalizeArpabet : normalizeIpa;
  if (!Array.isArray(phonemes)) return normalizeTimeline([]);
  const mapped = phonemes.flatMap((p: unknown) => {
    if (typeof p !== "object" || p === null) return [];
    const { phoneme, start } = p as Record<string, unknown>;
    const viseme = typeof phoneme === "string" ? lookup.get(normalize(phoneme)) : undefined;
    return viseme === undefined ? [] : [{ t: start as number, viseme }];
  });
  return normalizeTimeline(mergeConsecutive(mapped));
}
