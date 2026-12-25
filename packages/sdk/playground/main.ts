import { unzipSync } from "fflate";
import { createAvatar, loadAvatar, type AvatarBundle, type AvatarManifest, type LiveAvatar } from "../src/index";
import type { RendererPreference } from "../src/runtime/select";
import { createAvatarFromPhoto, exportSingleFile, exportZip, type CreateResult } from "../src/create/index";
import { fromAzureVisemes, fromElevenLabsAlignment, fromPhonemes, normalizeTimeline, type VisemeTimeline } from "../src/visemes/index";
import { fixtureLandmarks, fixtureTexture } from "../src/testing/fixture";
import { encodeLandmarks } from "../src/core/landmarks-codec";
import { createManualPanel } from "./manual";
import { downloadBlob, startRecording, type Recording } from "./record";

const SIZE = 512;
const TEXTURE = 640;
const SAMPLE_AUDIO = "./fixtures-local/audio.wav";
const SAMPLE_VISEMES = "./fixtures-local/visemes-azure.json";

const FIXTURE_MANIFEST: AvatarManifest = Object.freeze({
  format: "live-avatar",
  version: 1,
  name: "Test face",
  image: "fixture.png",
  size: TEXTURE,
  style: "photo",
  landmarks: encodeLandmarks(fixtureLandmarks()),
  colors: Object.freeze({ lip: "#b04a5a", eye: "#2a1c14" }),
  teethVisible: false,
});

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const ui = {
  stage: el<HTMLDivElement>("stage"),
  live: el<HTMLDivElement>("live"),
  fps: el<HTMLSpanElement>("fps"),
  status: el<HTMLSpanElement>("status"),
  player: el<HTMLAudioElement>("player"),
  log: el<HTMLPreElement>("log"),
  starter: el<HTMLSelectElement>("starter"),
  bundleFile: el<HTMLInputElement>("bundleFile"),
  photo: el<HTMLInputElement>("photo"),
  removeBg: el<HTMLInputElement>("removeBg"),
  zip: el<HTMLButtonElement>("downloadZip"),
  json: el<HTMLButtonElement>("downloadJson"),
  progress: el<HTMLDivElement>("progress"),
  issues: el<HTMLUListElement>("issues"),
  audioFile: el<HTMLInputElement>("audioFile"),
  sample: el<HTMLButtonElement>("sample"),
  mic: el<HTMLButtonElement>("mic"),
  micLips: el<HTMLInputElement>("micLips"),
  renderer: el<HTMLSelectElement>("renderer"),
  mouthMode: el<HTMLSelectElement>("mouthMode"),
  visemeFormat: el<HTMLSelectElement>("visemeFormat"),
  visemeFile: el<HTMLInputElement>("visemeFile"),
  visemeInfo: el<HTMLSpanElement>("visemeInfo"),
  override: el<HTMLInputElement>("override"),
  jawSweep: el<HTMLButtonElement>("jawSweep"),
  resetParams: el<HTMLButtonElement>("resetParams"),
  copyTargets: el<HTMLButtonElement>("copyTargets"),
  targetsJson: el<HTMLTextAreaElement>("targetsJson"),
  record: el<HTMLButtonElement>("record"),
  stopRecord: el<HTMLButtonElement>("stopRecord"),
};

const audioContext = new AudioContext();
const playerSource = audioContext.createMediaElementSource(ui.player);
playerSource.connect(audioContext.destination);
const manual = createManualPanel(
  { host: el("manual"), paramGrid: el("paramSliders"), targetGrid: el("targetSliders"), visemeSelect: el("visemeId"), previewBox: el("previewViseme") },
  SIZE,
);

let avatar: LiveAvatar | null = null;
let bundle: AvatarBundle | null = null;
let source = "test face";
let generation = 0;
let timeline: VisemeTimeline = [];
let mic: { readonly stream: MediaStream; readonly node: MediaStreamAudioSourceNode } | null = null;
let recording: Recording | null = null;
let lastCreated: Extract<CreateResult, { ok: true }> | null = null;
let createRun = 0;

function log(message: string): void {
  ui.log.textContent += `${new Date().toLocaleTimeString()} ${message}\n`;
  ui.log.scrollTop = ui.log.scrollHeight;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const rendererPref = (): RendererPreference => ui.renderer.value as RendererPreference;

function renderStatus(): void {
  const parts = [
    `state: ${avatar?.state ?? "n/a"}`,
    `renderer: ${manual.enabled ? `manual (${rendererPref()})` : (avatar?.renderer ?? "n/a")}`,
    `audio: ${audioContext.state}`,
    `mouth: ${ui.mouthMode.value}`,
    `source: ${source}`,
  ];
  ui.status.textContent = parts.join(" | ");
}

async function fixtureBundle(): Promise<AvatarBundle> {
  const image = await createImageBitmap(fixtureTexture(TEXTURE));
  return Object.freeze({ manifest: FIXTURE_MANIFEST, landmarks: fixtureLandmarks(), image });
}

function applyMouth(target: LiveAvatar): void {
  if (ui.mouthMode.value === "visemes" && timeline.length > 0) target.setVisemes(timeline, () => ui.player.currentTime);
  else target.clearVisemes();
}

function applyAudio(target: LiveAvatar): void {
  target.attachAudio(mic && ui.micLips.checked ? mic.node : playerSource);
  if (mic) target.attachMicrophone(mic.stream);
}

function wireEvents(created: LiveAvatar): void {
  created.on("statechange", renderStatus);
  created.on("ready", () => log("ready"));
  created.on("rendererfallback", (detail) => log(`rendererfallback ${JSON.stringify(detail)}`));
  created.on("error", (detail) => log(`error: ${errorText(detail)}`));
}

async function mount(): Promise<void> {
  const mine = ++generation;
  avatar?.destroy();
  avatar = null;
  if (!bundle) return;
  manual.setSource(bundle, rendererPref());
  try {
    const created = await createAvatar({ container: ui.live, avatar: bundle, size: SIZE, renderer: rendererPref(), audioContext, behavior: { seed: 1 } });
    if (mine !== generation) return created.destroy();
    avatar = created;
    wireEvents(created);
    applyAudio(created);
    applyMouth(created);
    log(`mounted ${source} on ${created.renderer}`);
  } catch (error) {
    log(`create failed: ${errorText(error)}`);
  }
  renderStatus();
}

async function showBundle(next: AvatarBundle, label: string): Promise<void> {
  bundle = next;
  source = label;
  await mount();
}

async function loadCatalog(): Promise<void> {
  try {
    const response = await fetch(`${__AVATARS_BASE__}catalog.json`);
    const catalog = (await response.json()) as { avatars: readonly { id: string; manifest: string }[] };
    ui.starter.append(...catalog.avatars.map((entry) => new Option(entry.id, entry.manifest)));
    log(`starter pack: ${catalog.avatars.length} avatars`);
  } catch (error) {
    log(`starter pack unavailable: ${errorText(error)}`);
  }
}

async function onStarter(): Promise<void> {
  const option = ui.starter.selectedOptions[0];
  if (!option || !option.value) return showBundle(await fixtureBundle(), "test face");
  try {
    await showBundle(await loadAvatar(`${__AVATARS_BASE__}${option.value}`), option.text);
  } catch (error) {
    log(`starter failed: ${errorText(error)}`);
  }
}

async function zipManifest(file: File): Promise<AvatarManifest> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const json = files["avatar.json"];
  if (!json) throw new Error("zip has no avatar.json");
  const manifest = JSON.parse(new TextDecoder().decode(json)) as AvatarManifest;
  const image = files[manifest.image];
  if (!image) throw new Error(`zip has no ${manifest.image}`);
  const type = manifest.image.endsWith(".png") ? "image/png" : "image/webp";
  return { ...manifest, image: URL.createObjectURL(new Blob([image as Uint8Array<ArrayBuffer>], { type })) };
}

async function onBundleFile(file: File): Promise<void> {
  try {
    const manifest = file.name.endsWith(".zip") ? await zipManifest(file) : (JSON.parse(await file.text()) as AvatarManifest);
    await showBundle(await loadAvatar(manifest), file.name);
  } catch (error) {
    log(`bundle failed: ${errorText(error)} (a lone avatar.json needs an embedded data: image)`);
  }
}

function setIssues(messages: readonly string[]): void {
  ui.issues.replaceChildren(...messages.map((message) => Object.assign(document.createElement("li"), { textContent: message })));
}

async function onPhoto(file: File): Promise<void> {
  const run = ++createRun;
  const started = performance.now();
  setIssues([]);
  [ui.zip.disabled, ui.json.disabled] = [true, true];
  lastCreated = null;
  try {
    const result = await createAvatarFromPhoto(file, {
      removeBackground: ui.removeBg.checked,
      name: file.name.replace(/\.[^.]+$/, "") || "Avatar",
      onProgress: (step) => run === createRun && (ui.progress.textContent = `step: ${step}`),
    });
    if (run !== createRun) return;
    const elapsed = Math.round(performance.now() - started);
    ui.progress.textContent = `done: ${result.ok ? "ok" : "rejected"} (${elapsed} ms)`;
    if (!result.ok) return setIssues(result.reasons.map((reason) => reason.message));
    lastCreated = result;
    [ui.zip.disabled, ui.json.disabled] = [false, false];
    log(`photo ok: tight ${result.tight}, backgroundRemoved ${result.backgroundRemoved}`);
    await showBundle(result.bundle, file.name);
  } catch (error) {
    if (run === createRun) setIssues([`create failed: ${errorText(error)}`]);
  }
}

function parseVisemes(raw: unknown): VisemeTimeline {
  const list = raw as never;
  switch (ui.visemeFormat.value) {
    case "azure":
      return fromAzureVisemes(list);
    case "elevenlabs":
      return fromElevenLabsAlignment(list);
    case "arpabet":
      return fromPhonemes(list, "arpabet");
    case "ipa":
      return fromPhonemes(list, "ipa");
    default:
      return normalizeTimeline(Array.isArray(raw) ? raw : []);
  }
}

function setTimeline(next: VisemeTimeline, label: string): void {
  timeline = next;
  ui.visemeInfo.textContent = `${label}: ${next.length} events, ends ${(next.at(-1)?.t ?? 0).toFixed(2)} s`;
  if (avatar) applyMouth(avatar);
  renderStatus();
}

async function playUrl(url: string): Promise<void> {
  if (ui.player.src.startsWith("blob:")) URL.revokeObjectURL(ui.player.src);
  ui.player.src = url;
  await audioContext.resume();
  ui.player.currentTime = 0;
  await ui.player.play();
}

async function onSample(): Promise<void> {
  try {
    const visemes = (await (await fetch(SAMPLE_VISEMES)).json()) as unknown;
    ui.visemeFormat.value = "azure";
    setTimeline(parseVisemes(visemes), "sample (Azure)");
    await playUrl(SAMPLE_AUDIO);
  } catch (error) {
    log(`sample speech unavailable (run: pnpm --filter live-avatar-sdk fixtures:sapi): ${errorText(error)}`);
  }
}

async function toggleMic(): Promise<void> {
  if (mic) {
    mic.stream.getTracks().forEach((track) => track.stop());
    mic.node.disconnect();
    mic = null;
  } else {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mic = { stream, node: audioContext.createMediaStreamSource(stream) };
  }
  ui.mic.textContent = `Mic: ${mic ? "on" : "off"}`;
  if (avatar) applyAudio(avatar);
}

function recordCanvas(): HTMLCanvasElement | null {
  if (manual.enabled) return manual.canvas;
  const canvases = ui.live.querySelectorAll("canvas");
  return canvases[canvases.length - 1] ?? null;
}

function onRecord(): void {
  const canvas = recordCanvas();
  if (!canvas || recording) return;
  void audioContext.resume();
  recording = startRecording(canvas, audioContext, mic ? [playerSource, mic.node] : [playerSource]);
  [ui.record.disabled, ui.stopRecord.disabled] = [true, false];
  log("recording...");
}

async function onStopRecord(): Promise<void> {
  if (!recording) return;
  const blob = await recording.stop();
  recording = null;
  [ui.record.disabled, ui.stopRecord.disabled] = [false, true];
  downloadBlob(blob, `avatar-${source.replace(/[^\w.-]+/g, "_")}-${ui.mouthMode.value}-${Date.now()}.webm`);
  log(`recorded ${(blob.size / 1024).toFixed(0)} KB ${blob.type}`);
}

function startFpsMeter(): void {
  let frames = 0;
  let since = performance.now();
  const tick = (now: number): void => {
    frames += 1;
    if (now - since >= 1000) {
      const fps = (frames * 1000) / (now - since);
      ui.fps.textContent = `fps ${fps.toFixed(0)}`;
      ui.fps.dataset.fps = fps.toFixed(1);
      [frames, since] = [0, now];
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function onFile(input: HTMLInputElement, fn: (file: File) => void): void {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) fn(file);
  });
}

function wireAvatarControls(): void {
  ui.starter.addEventListener("change", () => void onStarter());
  onFile(ui.bundleFile, (file) => void onBundleFile(file));
  onFile(ui.photo, (file) => void onPhoto(file));
  ui.zip.addEventListener("click", () => {
    if (lastCreated) void exportZip(lastCreated.manifest, lastCreated.image).then((blob) => downloadBlob(blob, "avatar.zip"));
  });
  ui.json.addEventListener("click", () => {
    if (!lastCreated) return;
    void exportSingleFile(lastCreated.manifest, lastCreated.image).then((single) =>
      downloadBlob(new Blob([JSON.stringify(single, null, 2)], { type: "application/json" }), "avatar.json"),
    );
  });
}

function wireAudioControls(): void {
  onFile(ui.audioFile, (file) => void playUrl(URL.createObjectURL(file)).catch((error: unknown) => log(errorText(error))));
  ui.sample.addEventListener("click", () => void onSample());
  ui.mic.addEventListener("click", () => void toggleMic().catch((error: unknown) => log(`mic: ${errorText(error)}`)));
  ui.micLips.addEventListener("change", () => avatar && applyAudio(avatar));
  ui.renderer.addEventListener("change", () => void mount());
  ui.player.addEventListener("play", () => void audioContext.resume());
  ui.mouthMode.addEventListener("change", () => {
    if (avatar) applyMouth(avatar);
    renderStatus();
  });
  onFile(ui.visemeFile, (file) =>
    void file.text().then((text) => setTimeline(parseVisemes(JSON.parse(text)), file.name)).catch((error: unknown) => log(`visemes: ${errorText(error)}`)),
  );
}

function wireManualControls(): void {
  ui.override.addEventListener("change", () => {
    manual.setEnabled(ui.override.checked);
    ui.stage.classList.toggle("manual", ui.override.checked);
    renderStatus();
  });
  ui.jawSweep.addEventListener("click", () => manual.jawSweep());
  ui.resetParams.addEventListener("click", () => manual.reset());
  ui.copyTargets.addEventListener("click", () => {
    const json = manual.targetsJson();
    ui.targetsJson.value = json;
    ui.targetsJson.style.display = "block";
    void navigator.clipboard?.writeText(json).then(() => log("viseme targets copied"), () => log("clipboard blocked; copy from the box"));
  });
  ui.record.addEventListener("click", onRecord);
  ui.stopRecord.addEventListener("click", () => void onStopRecord());
}

wireAvatarControls();
wireAudioControls();
wireManualControls();
startFpsMeter();
void loadCatalog().then(() => {
  const wanted = new URLSearchParams(location.search).get("starter");
  const match = [...ui.starter.options].find((option) => option.text === wanted);
  if (match) ui.starter.value = match.value;
  return onStarter();
});
