import { AvatarError } from "../core/errors.js";
import {
  DEFAULT_AUDIO_TUNING,
  INITIAL_FEATURE_STATE,
  computeFeatures,
  type AudioFeatures,
  type AudioTuning,
  type FeatureState,
} from "./features.js";

export type AudioSourceInput = HTMLMediaElement | MediaStream | AudioNode;

export interface AudioReading {
  readonly speech: AudioFeatures;
  readonly micRms: number;
}

export interface AudioTap {
  attach(src: AudioSourceInput): void;
  attachMicrophone(stream: MediaStream): void;
  read(): AudioReading;
  detach(): void;
}

const SPEECH_FFT_SIZE = 1024;
const MIC_FFT_SIZE = 256;
const SMOOTHING = 0.4;

const ZERO_FEATURES: AudioFeatures = Object.freeze({ open: 0, width: 0, round: 0, energy: 0 });
const SILENCE: AudioReading = Object.freeze({ speech: ZERO_FEATURES, micRms: 0 });

const elementSources = new WeakMap<AudioContext, WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>>();

function elementSource(ctx: AudioContext, element: HTMLMediaElement): MediaElementAudioSourceNode {
  const perContext = elementSources.get(ctx) ?? new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  elementSources.set(ctx, perContext);
  const cached = perContext.get(element);
  if (cached) return cached;
  let node: MediaElementAudioSourceNode;
  try {
    node = ctx.createMediaElementSource(element);
  } catch (cause) {
    throw new AvatarError("INVALID_INPUT", "media element is already connected to another AudioContext", { cause });
  }
  node.connect(ctx.destination);
  perContext.set(element, node);
  return node;
}

function sourceNodeFor(ctx: AudioContext, src: AudioSourceInput): AudioNode {
  if (src instanceof HTMLMediaElement) return elementSource(ctx, src);
  if (src instanceof MediaStream) return ctx.createMediaStreamSource(src);
  if (src instanceof AudioNode) {
    if (src.context !== ctx) {
      throw new AvatarError("INVALID_INPUT", "AudioNode belongs to a different AudioContext");
    }
    return src;
  }
  throw new AvatarError("INVALID_INPUT", "Unsupported audio source");
}

interface Channel {
  readonly analyser: AnalyserNode;
  connectSource(node: AudioNode): void;
  disconnectSource(): void;
  hasSource(): boolean;
}

function createChannel(ctx: AudioContext, fftSize: number): Channel {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = SMOOTHING;
  let source: AudioNode | null = null;
  const disconnectSource = (): void => {
    source?.disconnect(analyser);
    source = null;
  };
  return {
    analyser,
    connectSource(node) {
      disconnectSource();
      node.connect(analyser);
      source = node;
    },
    disconnectSource,
    hasSource: () => source !== null,
  };
}

function rootMeanSquare(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / samples.length);
}

export function createAudioTap(ctx: AudioContext, tuning: AudioTuning = DEFAULT_AUDIO_TUNING): AudioTap {
  const speech = createChannel(ctx, SPEECH_FFT_SIZE);
  const mic = createChannel(ctx, MIC_FFT_SIZE);
  // Per-frame buffers are preallocated and reused (allocation-free reads).
  const speechTime = new Float32Array(speech.analyser.fftSize);
  const speechFreq = new Uint8Array(speech.analyser.frequencyBinCount);
  const micTime = new Float32Array(mic.analyser.fftSize);
  let featureState: FeatureState = INITIAL_FEATURE_STATE;

  const readSpeech = (): AudioFeatures => {
    speech.analyser.getFloatTimeDomainData(speechTime);
    speech.analyser.getByteFrequencyData(speechFreq);
    const next = computeFeatures(speechTime, speechFreq, ctx.sampleRate, featureState, tuning);
    featureState = next.state;
    return next.features;
  };

  const readMic = (): number => {
    if (!mic.hasSource()) return 0;
    mic.analyser.getFloatTimeDomainData(micTime);
    return rootMeanSquare(micTime);
  };

  return {
    attach: (src) => speech.connectSource(sourceNodeFor(ctx, src)),
    attachMicrophone: (stream) => mic.connectSource(ctx.createMediaStreamSource(stream)),
    read() {
      if (ctx.state !== "running") return SILENCE;
      return Object.freeze({ speech: readSpeech(), micRms: readMic() });
    },
    detach() {
      speech.disconnectSource();
      mic.disconnectSource();
      featureState = INITIAL_FEATURE_STATE;
    },
  };
}
