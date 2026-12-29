// Renders the share images and icons in public/. Run after changing a page heading: pnpm --filter live-avatar-site og
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { APP, readPages } from "./build.mjs";
import { esc } from "./markup.mjs";

const REPO = join(APP, "../..");
const { chromium } = createRequire(join(REPO, "packages/sdk/package.json"))("playwright");
const FACES = { home: "as-f-13", avatars: "eu-f-1", docs: "eu-m-1", guides: "af-f-4", "react-talking-avatar": "as-m-1", "elevenlabs-lip-sync": "sa-f-1", "openai-voice-avatar": "af-m-1", "streaming-vs-client-side-avatars": "as-f-4" };
const data = (file, type) => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const font = data(join(APP, "assets/fonts/bricolage.woff2"), "font/woff2");
const icon = readFileSync(join(APP, "public/favicon.svg"), "utf8");

const card = (page) => `<style>@font-face{font-family:B;src:url(${font});font-weight:200 800}*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#F5F3EF;font-family:B;color:#0F1115;position:relative;overflow:hidden}
.disc{position:absolute;right:-50px;top:-20px;width:640px;height:690px;border-radius:46% 0 0 58%;background:radial-gradient(circle at 70% 25%,#FFE0A6,transparent 55%),radial-gradient(circle at 25% 75%,#C6E0FA,transparent 55%),#FFC0B0}
img{position:absolute;right:0;bottom:0;width:560px}h1{position:absolute;left:64px;top:150px;width:590px;font-size:68px;line-height:1.02;letter-spacing:-.035em;font-weight:800;text-wrap:balance}
.logo{position:absolute;left:64px;top:60px;display:flex;gap:14px;align-items:center;font-size:28px;font-weight:600}.logo svg{width:38px}p{position:absolute;left:64px;bottom:56px;font-size:27px;color:#535A67}</style>
<div class="disc"></div><img src="${data(join(REPO, "packages/avatars/realistic", FACES[page.og], "avatar.webp"), "image/webp")}"><div class="logo">${icon}live-avatar-sdk</div><h1>${esc(page.og === "home" ? "Open-source talking avatars for the web" : page.heading)}</h1><p>Free, MIT licensed, runs in the browser</p>`;

mkdirSync(join(APP, "public/og"), { recursive: true });
const browser = await chromium.launch();
const shot = async (html, width, height, file, transparent = false) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(APP, "public", file), omitBackground: transparent });
  await page.close();
};
for (const page of readPages().filter((p) => !p.noindex)) await shot(card(page), 1200, 630, `og/${page.og}.png`);
for (const size of [180, 512]) await shot(`<style>body{margin:0;background:#CF2F23}svg{display:block;width:${size}px}</style>${icon}`, size, size, `icon-${size}.png`);
await browser.close();
