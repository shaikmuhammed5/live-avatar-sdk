export type Vowel = "a" | "e" | "i" | "o" | "u";
/** bilabial closes the lips (b, m, p); fricative is a hiss (f, s); plosive a short burst (t, k). */
export type Onset = "none" | "bilabial" | "fricative" | "plosive";
export type Word = readonly (readonly [Onset, Vowel])[];

export interface Syllable {
  readonly start: number;
  readonly duration: number;
  readonly onset: Onset;
  readonly vowel: Vowel;
  readonly pitch: number;
}

export interface PlanOptions {
  readonly rate?: number;
}

/** Adult formants (Hz) for each vowel: open a, spread e/i, rounded o/u. */
export const FORMANTS: Readonly<Record<Vowel, readonly [number, number, number]>> = Object.freeze({
  a: [750, 1250, 2600],
  e: [480, 1900, 2600],
  i: [300, 2300, 3000],
  o: [500, 900, 2500],
  u: [320, 800, 2350],
});

/** Reads roughly "mama, pi-po, fa-se, tu-ki, bo-ba, a-u-i": wide, round and closed mouths in turn. */
export const SAMPLE_PHRASE: readonly Word[] = Object.freeze([
  [["bilabial", "a"], ["bilabial", "a"]],
  [["plosive", "i"], ["bilabial", "o"]],
  [["fricative", "a"], ["fricative", "e"]],
  [["plosive", "u"], ["plosive", "i"]],
  [["bilabial", "o"], ["bilabial", "a"]],
  [["none", "a"], ["none", "u"], ["none", "i"]],
  [["fricative", "o"], ["bilabial", "e"], ["plosive", "a"]],
]);

const SYLLABLE_S = 0.26;
const WORD_GAP_S = 0.22;
const BASE_PITCH = 150;
const PITCH_SPREAD = 0.18;

/** Lays the phrase out on a timeline with a gentle falling intonation per word. */
export function planSyllables(phrase: readonly Word[], options: PlanOptions = {}): readonly Syllable[] {
  const rate = options.rate ?? 1;
  const out: Syllable[] = [];
  let t = 0;
  for (const word of phrase) {
    word.forEach(([onset, vowel], i) => {
      const fall = word.length > 1 ? i / (word.length - 1) : 0;
      const pitch = BASE_PITCH * (1 + PITCH_SPREAD * (0.5 - fall));
      out.push(Object.freeze({ start: t / rate, duration: SYLLABLE_S / rate, onset, vowel, pitch }));
      t += SYLLABLE_S;
    });
    t += WORD_GAP_S;
  }
  return Object.freeze(out);
}
