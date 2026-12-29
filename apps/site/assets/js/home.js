import { audioContext, mountFace } from "./face.js";
import { isSpeaking, speak, stopSpeaking } from "./voice.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const MINUTES_PER_CHAT = 5;
const RATE_PER_MINUTE = 0.35;
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/* hero */
const LINES = [
  "Hi. I'm one portrait, animated right here in your browser. No video is streaming to you.",
  "Your device draws every frame of me, so nobody pays for a video server by the minute.",
  "Give me any voice. I follow the sound, and closed lips on words like maple, bubble and pepper.",
];
const hero = mountFace($("#hero-face"), { onRelease: stopSpeaking });
const caption = $("#hero-caption");
let line = 0;

function captionWords(el, text) {
  el.replaceChildren(...text.split(" ").flatMap((w) => [Object.assign(document.createElement("span"), { textContent: w }), " "]));
  return [...el.querySelectorAll("span")];
}
async function say(face, text, el, button) {
  await face.ready;
  if (!face.avatar) return false;
  if (isSpeaking(face.avatar)) { stopSpeaking(); return false; }
  stopSpeaking();
  const spans = el ? captionWords(el, text) : [];
  const label = button?.textContent;
  if (button) button.textContent = "Stop";
  return speak(text, face.avatar, {
    onWord: (k) => spans.forEach((s, i) => s.classList.toggle("on", i === k)),
    onEnd: () => { spans.forEach((s) => s.classList.remove("on")); if (button) button.textContent = label; },
  });
}
$("#hero-talk").addEventListener("click", (e) => say(hero, LINES[line++ % LINES.length], caption, e.currentTarget));
$$("#hero-cast button").forEach((b) => b.addEventListener("click", async () => {
  stopSpeaking();
  $$("#hero-cast button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  await hero.show(b.dataset.id).catch(() => undefined);
}));

/* your words, your audio, your microphone */
const own = mountFace($("#try-face"), { onRelease: () => quiet() });
const status = $("#try-status");
const player = $("#try-audio");
let mic = null;

function stopMic() {
  mic?.getTracks().forEach((t) => t.stop());
  mic = null;
  $("#try-mic").textContent = "Use my microphone";
}
function quiet() { stopSpeaking(); player.pause(); stopMic(); }

$("#try-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("#try-text").value.trim();
  if (!text) { status.textContent = "Type a line first."; return; }
  if (own.avatar && isSpeaking(own.avatar)) { stopSpeaking(); return; }
  quiet();
  const heard = await say(own, text, null, $("#try-say"));
  status.textContent = heard ? "Speaking with your browser's own voice." : "Your browser has no voice installed, so the lips move without sound.";
});
$("#try-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !own.avatar) return;
  quiet();
  if (player.src) URL.revokeObjectURL(player.src);
  player.src = URL.createObjectURL(file);
  player.hidden = false;
  try {
    await audioContext().resume();
    own.avatar.clearVisemes();
    own.avatar.attachAudio(player);
    await player.play();
    status.textContent = "Lips follow the sound of your file. It stays on this device.";
  } catch {
    status.textContent = "This browser could not play that file. Try an MP3 or WAV.";
  }
});
$("#try-mic").addEventListener("click", async (e) => {
  if (mic) { stopMic(); status.textContent = "Microphone off."; return; }
  if (!own.avatar) return;
  quiet();
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    await audioContext().resume();
    own.avatar.clearVisemes();
    own.avatar.attachAudio(mic);
    e.target.textContent = "Stop the microphone";
    status.textContent = "Talk, and the avatar mirrors you. Nothing is recorded or sent.";
  } catch {
    stopMic();
    status.textContent = "The microphone is blocked. Allow it in your browser to try this.";
  }
});

/* cost */
const slider = $("#cost-range");
function cost() {
  const chats = Math.round(10 ** Number(slider.value) / 100) * 100;
  $("#cost-chats").textContent = chats.toLocaleString("en-US");
  $("#cost-stream").textContent = money.format(chats * MINUTES_PER_CHAT * RATE_PER_MINUTE);
  slider.setAttribute("aria-valuetext", `${chats.toLocaleString("en-US")} conversations a month`);
}
slider.addEventListener("input", cost);
cost();

/* offline */
const net = $("#net-state");
const showNet = () => { net.textContent = navigator.onLine ? "Online. Now disconnect your Wi\u2011Fi." : "Offline, and still being drawn."; net.dataset.off = String(!navigator.onLine); };
addEventListener("online", showNet);
addEventListener("offline", showNet);
showNet();

/* places it fits */
$$(".use").forEach((card) => {
  const face = mountFace(card.querySelector(".face"), { onRelease: stopSpeaking });
  card.querySelector("button").addEventListener("click", (e) => say(face, e.currentTarget.dataset.line, null, e.currentTarget));
});
