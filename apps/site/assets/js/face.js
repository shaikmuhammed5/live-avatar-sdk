import { createAvatar } from "../sdk/index.js";

const root = document.body.dataset.root;
export const packBase = (host) => new URL(`${root}${host.dataset.pack}/`, document.baseURI).href;
const NEAR = "300px";
let context = null;

/** One AudioContext for the page. It starts suspended until the visitor clicks something that speaks. */
export function audioContext() {
  context ??= new AudioContext();
  return context;
}

/**
 * Turns `<div class="face" data-id data-pack><img></div>` into a live SDK avatar while it is near the viewport.
 * The still portrait stays until the first frame is ready and comes back when the avatar is released.
 */
export function mountFace(host, { onRelease } = {}) {
  let avatar = null;
  let turn = 0;
  let id = host.dataset.id;
  const face = {
    get avatar() { return avatar; },
    get id() { return id; },
    ready: null,
    async show(next) {
      id = next;
      host.dataset.id = next;
      const img = host.querySelector("img");
      if (img) img.src = `${packBase(host)}realistic/${next.replace(/^(real|stylized)-/, "")}/avatar.webp`;
      if (avatar) await avatar.swapAvatar(next);
    },
  };
  async function start() {
    const mine = ++turn;
    const startedAs = id;
    try {
      const made = await createAvatar({ container: host, avatar: id, avatarBase: packBase(host), audioContext: audioContext(), size: host.clientWidth || undefined });
      if (mine !== turn) { made.destroy(); return; }
      avatar = made;
      host.classList.add("live");
      if (id !== startedAs) await made.swapAvatar(id); // the visitor picked another face while this one loaded
    } catch (error) {
      host.dataset.error = error.code ?? "FAILED"; // the still portrait stays in place
    }
  }
  function stop() {
    turn += 1;
    if (avatar) onRelease?.(avatar);
    avatar?.destroy();
    avatar = null;
    host.classList.remove("live");
  }
  new IntersectionObserver((entries) => {
    const near = entries.at(-1).isIntersecting;
    if (near && !avatar) face.ready = start();
    if (!near) stop();
  }, { rootMargin: NEAR }).observe(host);
  return face;
}
