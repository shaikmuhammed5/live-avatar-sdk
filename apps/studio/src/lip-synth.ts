import { FORMANTS, SAMPLE_PHRASE, planSyllables, type Syllable } from "./lip-sample";

export interface SamplePlayback {
  /** The voice as a stream, to hand to `attachAudio`; the speakers get it separately. */
  readonly stream: MediaStream;
  readonly done: Promise<void>;
  stop(): void;
}

const LEAD_IN_S = 0.08;
const VOICE_GAIN = 0.32;
const ATTACK_S = 0.03;
const RELEASE_S = 0.06;
const CLOSURE_S = 0.07;
const HISS_S = 0.09;
const BURST_S = 0.025;
const FORMANT_Q = 9;
const FORMANT_LEVELS = [1, 0.55, 0.25] as const;

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function scheduleVowel(ctx: AudioContext, out: AudioNode, s: Syllable, t0: number): void {
  const voiceStart = t0 + s.start + (s.onset === "none" ? 0 : s.onset === "bilabial" ? CLOSURE_S : BURST_S);
  const end = t0 + s.start + s.duration;
  const source = ctx.createOscillator();
  source.type = "sawtooth";
  source.frequency.setValueAtTime(s.pitch, voiceStart);
  source.frequency.linearRampToValueAtTime(s.pitch * 0.94, end);
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0, voiceStart);
  envelope.gain.linearRampToValueAtTime(VOICE_GAIN, voiceStart + ATTACK_S);
  envelope.gain.setValueAtTime(VOICE_GAIN, end - RELEASE_S);
  envelope.gain.linearRampToValueAtTime(0, end);
  FORMANTS[s.vowel].forEach((hz, i) => {
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = hz;
    band.Q.value = FORMANT_Q;
    const level = ctx.createGain();
    level.gain.value = FORMANT_LEVELS[i] ?? 0;
    source.connect(band).connect(level).connect(envelope);
  });
  envelope.connect(out);
  source.start(voiceStart);
  source.stop(end);
}

function scheduleNoise(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, s: Syllable, t0: number): void {
  if (s.onset !== "fricative" && s.onset !== "plosive") return;
  const start = t0 + s.start;
  const length = s.onset === "fricative" ? HISS_S : BURST_S;
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = s.onset === "fricative" ? 3500 : 1800;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.18, start);
  envelope.gain.linearRampToValueAtTime(0, start + length);
  source.connect(filter).connect(envelope).connect(out);
  source.start(start);
  source.stop(start + length);
}

/** Plays a synthetic, speech-like phrase through `ctx` and exposes it as a stream for lip-sync. */
export function playSample(ctx: AudioContext): SamplePlayback {
  const plan = planSyllables(SAMPLE_PHRASE);
  const bus = ctx.createGain();
  const capture = ctx.createMediaStreamDestination();
  bus.connect(ctx.destination);
  bus.connect(capture);
  const noise = noiseBuffer(ctx);
  const t0 = ctx.currentTime + LEAD_IN_S;
  for (const s of plan) {
    scheduleVowel(ctx, bus, s, t0);
    scheduleNoise(ctx, bus, noise, s, t0);
  }
  const last = plan[plan.length - 1];
  const lengthMs = ((last ? last.start + last.duration : 0) + LEAD_IN_S) * 1000;
  let finish = (): void => undefined;
  const done = new Promise<void>((resolve) => (finish = resolve));
  const timer = setTimeout(() => stop(), lengthMs + 100);
  function stop(): void {
    clearTimeout(timer);
    bus.disconnect();
    finish();
  }
  return { stream: capture.stream, done, stop };
}
