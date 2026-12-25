import type { AudioFeatures } from "../audio/features.js";
import type { MouthParams, VisemeTarget } from "./types.js";

const MODE_EASE_SECONDS = 0.12;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Blends the audio mouth (with its audio-only lip `press`) into the viseme mouth as the viseme mode eases in. */
export function mixMouth(
  fft: AudioFeatures,
  press: number,
  sample: { readonly target: VisemeTarget; readonly active: boolean },
  prevMode: number,
  dt: number,
): { readonly mouth: MouthParams; readonly mode: number } {
  const step = dt / MODE_EASE_SECONDS;
  const mode = clamp01(sample.active ? prevMode + step : prevMode - step);
  const { target } = sample;
  const mouth: MouthParams = Object.freeze({
    jawOpen: lerp(fft.open, Math.min(fft.open, target.jawOpenMax), mode),
    mouthWide: lerp(fft.width, target.mouthWide, mode),
    mouthRound: lerp(fft.round, target.mouthRound, mode),
    lipPress: lerp(press, target.lipPress, mode),
    tongueUp: lerp(0, target.tongueUp, mode),
  });
  return Object.freeze({ mouth, mode });
}
