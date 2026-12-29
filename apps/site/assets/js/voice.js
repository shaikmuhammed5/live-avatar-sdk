import { fromElevenLabsAlignment } from "../sdk/visemes.js";
import { audioContext } from "./face.js";

const RATE = 1;
const LETTER_S = 0.068;
const WORD_MIN_S = 0.14;
const SLOT_S = 100; // each word owns its own stretch of the viseme timeline, so a word event can re-anchor it
const START_WAIT_MS = 900;
const GUIDE_LEVEL = 0.5;
let active = null;

export const wordSeconds = (word) => Math.max(WORD_MIN_S, word.replace(/[^\p{L}\p{N}]/gu, "").length * LETTER_S);
export const pauseSeconds = (word) => (/[.?!]$/.test(word) ? 0.42 : /[,;:]$/.test(word) ? 0.24 : 0.03);

/** Word k's letters, spread evenly over its length, as the character timing an ElevenLabs response would hold. */
export function wordTimeline(words) {
  const characters = [];
  const character_start_times_seconds = [];
  words.forEach((word, k) => {
    const letters = [...word.replace(/[^\p{L}\p{N}]/gu, "")];
    const step = wordSeconds(word) / Math.max(1, letters.length);
    letters.forEach((letter, i) => { characters.push(letter); character_start_times_seconds.push(k * SLOT_S + i * step); });
    characters.push(" ");
    character_start_times_seconds.push(k * SLOT_S + wordSeconds(word));
  });
  return fromElevenLabsAlignment({ characters, character_start_times_seconds });
}

/** A vowel-like tone that only the avatar hears: browser speech cannot be read by Web Audio. */
function guideTone(ctx) {
  const source = ctx.createOscillator();
  source.type = "sawtooth";
  source.frequency.value = 150;
  const level = ctx.createGain();
  level.gain.value = 0;
  for (const hz of [650, 1700]) {
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = hz;
    band.Q.value = 4;
    source.connect(band).connect(level);
  }
  source.start();
  return { level, stop: () => source.stop() }; // the SDK disconnects the node itself when the next source arrives
}

function pickVoice(voices) {
  const english = voices.filter((v) => /^en/i.test(v.lang));
  const onDevice = english.filter((v) => v.localService); // online voices send the text to their maker
  return onDevice.find((v) => /samantha|aria|jenny|zira/i.test(v.name)) ?? onDevice[0] ?? english[0] ?? null;
}

/** With an avatar, asks about or stops only that avatar's speech. */
export const isSpeaking = (avatar) => active !== null && (!avatar || active.avatar === avatar);
export function stopSpeaking(avatar) { if (isSpeaking(avatar)) active.stop(); }

/**
 * Speaks `text` with the browser's own voice and moves `avatar` with it.
 * Returns whether the browser has a voice to speak with. Word events from the voice keep the lips in step; without a voice the words play silently at an estimated pace.
 */
export function speak(text, avatar, { onWord, onEnd } = {}) {
  stopSpeaking();
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || !avatar) { onEnd?.(); return false; }
  let from = 0;
  const starts = words.map((w) => { const at = text.indexOf(w, from); from = at + w.length; return at; });
  const ctx = audioContext();
  ctx.resume().catch(() => undefined);
  const guide = guideTone(ctx);
  let index = -1;
  let wordStart = 0;
  let timer = 0;
  let heardWords = false;
  let done = false;

  avatar.attachAudio(guide.level);
  avatar.setVisemes(wordTimeline(words), () => (index < 0 ? -1 : index * SLOT_S + Math.min(SLOT_S - 1, (performance.now() - wordStart) / 1000)));

  function word(k) {
    index = k;
    wordStart = performance.now();
    const now = ctx.currentTime;
    const gain = guide.level.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(GUIDE_LEVEL, now, 0.02);
    gain.setTargetAtTime(0, now + wordSeconds(words[k]), 0.03);
    onWord?.(k);
  }
  function selfPaced(k) {
    if (done || heardWords) return;
    if (k >= words.length) { if (!voiceRunning) finish(); return; }
    word(k);
    timer = setTimeout(() => selfPaced(k + 1), (wordSeconds(words[k]) + pauseSeconds(words[k])) * 1000);
  }
  let voiceRunning = false;
  function finish() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    active = null;
    avatar.clearVisemes();
    guide.stop();
    onEnd?.();
  }
  active = { avatar, stop() { globalThis.speechSynthesis?.cancel(); finish(); } };

  const synth = globalThis.speechSynthesis;
  if (!synth || !synth.getVoices().length) { selfPaced(0); return false; }
  const line = new SpeechSynthesisUtterance(text);
  line.rate = RATE;
  line.voice = pickVoice(synth.getVoices());
  line.onstart = () => { voiceRunning = true; clearTimeout(timer); timer = setTimeout(() => selfPaced(0), 350); };
  line.onboundary = (e) => {
    if (done || (e.name && e.name !== "word")) return;
    heardWords = true;
    clearTimeout(timer);
    const k = starts.findLastIndex((s) => s <= e.charIndex);
    if (k > index) word(k);
  };
  line.onend = finish;
  line.onerror = () => { voiceRunning = false; if (index < 0 && !done) selfPaced(0); else finish(); };
  synth.cancel();
  synth.speak(line);
  timer = setTimeout(() => { if (!voiceRunning) selfPaced(0); }, START_WAIT_MS);
  return true;
}
// Some browsers fill the voice list late; asking once at load starts that.
globalThis.speechSynthesis?.getVoices();
