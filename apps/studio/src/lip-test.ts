import { playSample } from "./lip-synth";

type Mode = "idle" | "sample" | "mic" | "file";

interface AudioTarget extends HTMLElement {
  attachAudio(src: HTMLMediaElement | MediaStream | AudioNode): void;
}

export interface LipTestUi {
  readonly target: AudioTarget;
  readonly sample: HTMLButtonElement;
  readonly mic: HTMLButtonElement;
  readonly file: HTMLInputElement;
  readonly stop: HTMLButtonElement;
  readonly status: HTMLElement;
}

const STATUS: Record<Mode, string> = {
  idle: "Play the sample, talk into your microphone or load a speech clip to watch the mouth.",
  sample: "Playing the sample phrase: open, round and closed mouth shapes in turn.",
  mic: "Listening to your microphone. Speak and watch the lips.",
  file: "Playing your clip.",
};

/** Wires the Studio's lip-sync test controls to the preview avatar; one source plays at a time. */
export function setupLipTest(ui: LipTestUi): void {
  let ctx: AudioContext | undefined;
  let release: () => void = () => undefined;
  let session = 0;
  const player = new Audio();
  player.addEventListener("ended", () => {
    stopCurrent();
    setMode("idle");
  });

  function setMode(mode: Mode, detail?: string): void {
    ui.status.textContent = detail ?? STATUS[mode];
    ui.stop.disabled = mode === "idle";
    for (const [button, owner] of [
      [ui.sample, "sample"],
      [ui.mic, "mic"],
    ] as const) {
      button.setAttribute("aria-pressed", String(mode === owner));
    }
  }

  function stopCurrent(): void {
    session++;
    release();
    release = () => undefined;
  }

  function startSample(): void {
    stopCurrent();
    ctx ??= new AudioContext();
    void ctx.resume();
    const playback = playSample(ctx);
    ui.target.attachAudio(playback.stream);
    release = () => playback.stop();
    const mine = session;
    void playback.done.then(() => {
      if (session === mine) setMode("idle");
    });
    setMode("sample");
  }

  async function startMic(): Promise<void> {
    stopCurrent();
    const mine = session;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const stopTracks = (): void => stream.getTracks().forEach((t) => t.stop());
      // Another source, or Stop, was chosen while the permission prompt was open.
      if (session !== mine) return stopTracks();
      ui.target.attachAudio(stream);
      release = stopTracks;
      setMode("mic");
    } catch {
      if (session === mine) setMode("idle", "Microphone unavailable. Allow access in the browser, or use the sample.");
    }
  }

  function startFile(file: File): void {
    stopCurrent();
    const url = URL.createObjectURL(file);
    player.src = url;
    ui.target.attachAudio(player);
    release = () => {
      player.pause();
      URL.revokeObjectURL(url);
    };
    const mine = session;
    // Pausing or replacing a clip that is still loading rejects its play(); only a failure of the current clip counts.
    void player.play().catch(() => {
      if (session !== mine) return;
      stopCurrent();
      setMode("idle", "That file could not be played.");
    });
    setMode("file", `Playing ${file.name}.`);
  }

  ui.sample.addEventListener("click", startSample);
  ui.mic.addEventListener("click", () => void startMic());
  ui.file.addEventListener("change", () => {
    const file = ui.file.files?.[0];
    if (file) startFile(file);
    ui.file.value = "";
  });
  ui.stop.addEventListener("click", () => {
    stopCurrent();
    setMode("idle");
  });
  setMode("idle");
}
