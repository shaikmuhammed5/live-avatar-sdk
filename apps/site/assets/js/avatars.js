import { mountFace } from "./face.js";
import { isSpeaking, speak, stopSpeaking } from "./voice.js";

const $ = (s) => document.querySelector(s);
const cards = [...document.querySelectorAll(".av")];
const filters = [...document.querySelectorAll("#filters select")];
const face = mountFace($("#pick-face"), { onRelease: stopSpeaking });

function apply() {
  const want = Object.fromEntries(filters.map((f) => [f.name, f.value]));
  const shown = cards.filter((c) => {
    const ok = Object.entries(want).every(([key, value]) => !value || c.dataset[key] === value);
    c.parentElement.hidden = !ok;
    return ok;
  }).length;
  $("#count").textContent = shown === 1 ? "1 avatar" : `${shown} avatars`;
  $("#none").hidden = shown > 0;
}

async function pick(card) {
  stopSpeaking();
  cards.forEach((c) => c.setAttribute("aria-pressed", String(c === card)));
  const { id } = card.dataset;
  $("#pick-id").textContent = id;
  $("#pick-code").dataset.copy = `<live-avatar src="${id}" size="384"></live-avatar>`;
  $("#pick-code-text").textContent = $("#pick-code").dataset.copy;
  history.replaceState(null, "", `#${id}`);
  await face.show(id).catch(() => undefined);
}

$("#filters").addEventListener("submit", (e) => e.preventDefault());
cards.forEach((c) => c.addEventListener("click", () => pick(c)));
filters.forEach((f) => f.addEventListener("change", apply));
$("#reset").addEventListener("click", () => {
  filters.forEach((f) => { f.value = ""; f.dispatchEvent(new Event("change", { bubbles: true })); });
});
$("#pick-talk").addEventListener("click", async (e) => {
  if (isSpeaking()) { stopSpeaking(); return; }
  const button = e.currentTarget;
  await face.ready;
  if (!face.avatar) return;
  const label = button.textContent;
  button.textContent = "Stop";
  speak("Hello. Pick me, and I will say whatever your app needs to say.", face.avatar, { onEnd: () => { button.textContent = label; } });
});
const linked = cards.find((c) => `#${c.dataset.id}` === location.hash);
if (linked) pick(linked);
apply();
