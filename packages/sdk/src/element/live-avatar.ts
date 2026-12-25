import type { AudioSourceInput } from "../audio/tap.js";
import { createAvatar, type AvatarEvent, type LiveAvatar } from "../runtime/avatar.js";
import type { AudioClock } from "../visemes/types.js";

const EVENTS: readonly AvatarEvent[] = ["ready", "error", "rendererfallback", "statechange"];
const HOST_STYLE = ":host{display:inline-block}";

// Lets the module load where HTMLElement does not exist (SSR); the class is never instantiated there.
const Base = typeof HTMLElement === "undefined" ? (class {} as unknown as typeof HTMLElement) : HTMLElement;

interface Visemes {
  readonly timeline: readonly unknown[];
  readonly clock?: AudioClock;
}

/**
 * `<live-avatar src renderer size avatar-base>`. `src` is a built-in avatar id such as "real-as-f-4" or a manifest URL.
 * An empty `avatar-base` counts as absent. `src` changes swap the avatar; `renderer`, `size` or `avatar-base` changes recreate it.
 * Audio, microphone and `setVisemes` are replayed onto a recreated avatar. Call `pushVisemes` after `ready`.
 */
export class LiveAvatarElement extends Base {
  static observedAttributes: readonly string[] = ["src", "renderer", "size", "avatar-base"];

  #avatar: LiveAvatar | null = null;
  #generation = 0;
  #started = false;
  #active = false;
  #mount: HTMLDivElement | null = null;
  #audio: AudioSourceInput | null = null;
  #mic: MediaStream | null = null;
  #visemes: Visemes | null = null;
  #lastError: unknown = null;

  get avatar(): LiveAvatar | null {
    return this.#avatar;
  }

  attachAudio(src: AudioSourceInput): void {
    this.#audio = src;
    this.#avatar?.attachAudio(src);
  }

  attachMicrophone(stream: MediaStream): void {
    this.#mic = stream;
    this.#avatar?.attachMicrophone(stream);
  }

  setVisemes(timeline: readonly unknown[], clock?: AudioClock): void {
    this.#visemes = { timeline, clock };
    this.#avatar?.setVisemes(timeline, clock);
  }

  pushVisemes(events: readonly unknown[]): void {
    this.#avatar?.pushVisemes(events);
  }

  clearVisemes(): void {
    this.#visemes = null;
    this.#avatar?.clearVisemes();
  }

  connectedCallback(): void {
    this.#active = true;
    this.#start();
  }

  disconnectedCallback(): void {
    this.#active = false;
    this.#stop();
  }

  attributeChangedCallback(name: string, previous: string | null, next: string | null): void {
    if (previous === next || !this.#active) return;
    if (name === "src" && this.#avatar && next) {
      this.#swap(next);
      return;
    }
    if (this.#started || name === "src") this.#restart();
  }

  #container(): HTMLDivElement {
    if (this.#mount) return this.#mount;
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = HOST_STYLE;
    this.#mount = document.createElement("div");
    root.append(style, this.#mount);
    return this.#mount;
  }

  #start(): void {
    const src = this.getAttribute("src");
    if (!src || this.#started) return;
    this.#started = true;
    const generation = ++this.#generation;
    const size = this.getAttribute("size");
    const renderer = this.getAttribute("renderer") as "auto" | "webgl" | "canvas2d" | null;
    const avatarBase = this.getAttribute("avatar-base")?.trim() || undefined;
    createAvatar({
      container: this.#container(),
      avatar: src,
      renderer: renderer ?? undefined,
      size: size === null ? undefined : Number(size),
      avatarBase,
    }).then(
      (avatar) => (generation === this.#generation ? this.#adopt(avatar) : avatar.destroy()),
      (cause: unknown) => generation === this.#generation && this.#emit("error", cause),
    );
  }

  #stop(): void {
    this.#generation += 1;
    this.#started = false;
    this.#avatar?.destroy();
    this.#avatar = null;
  }

  #restart(): void {
    this.#stop();
    this.#start();
  }

  #adopt(avatar: LiveAvatar): void {
    this.#avatar = avatar;
    EVENTS.forEach((name) => avatar.on(name, (detail) => this.#emit(name, detail)));
    if (this.#audio) avatar.attachAudio(this.#audio);
    if (this.#mic) avatar.attachMicrophone(this.#mic);
    if (this.#visemes) avatar.setVisemes(this.#visemes.timeline, this.#visemes.clock);
  }

  #swap(src: string): void {
    this.#avatar?.swapAvatar(src).catch((cause: unknown) => {
      if (cause !== this.#lastError) this.#emit("error", cause);
    });
  }

  #emit(name: AvatarEvent, detail: unknown): void {
    if (name === "error") this.#lastError = detail;
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: false, composed: false }));
  }
}
