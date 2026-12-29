import { SITE } from "./config.mjs";
import { esc } from "./markup.mjs";

const NAV = [["#how", "How it works", ""], ["avatars/", "Avatars"], ["guides/", "Guides"], ["docs/", "Docs"]];

const nav = (page, root) => NAV.map(([href, label]) => {
  const target = href.startsWith("#") ? `${page.path === "" ? "" : root}${href}` : `${root}${href}`;
  const current = !href.startsWith("#") && page.path.startsWith(href) ? ' aria-current="page"' : "";
  return `<a href="${target}"${current}>${label}</a>`;
}).join("");

const footer = (root, guides, version) => `<footer class="foot"><div class="wrap">
 <div class="foot-lead"><a class="logo" href="${root}"><i></i>live-avatar-sdk</a><p>Open-source talking avatars, drawn on your visitor's own device. MIT licensed, version ${version}.</p></div>
 <nav aria-label="Product"><strong>Product</strong><a href="${root}avatars/">Avatar gallery</a><a href="${root}docs/">Documentation</a><a href="${SITE.repo}">GitHub</a><a href="${SITE.npm}">npm</a></nav>
 <nav aria-label="Guides"><strong>Guides</strong>${guides.map((g) => `<a href="${root}${g.path}">${esc(g.crumb)}</a>`).join("")}</nav>
 <p class="foot-note">live-avatar-sdk is an independent open-source project. It is not affiliated with HeyGen or its LiveAvatar product, or with any other vendor named on this site.</p>
</div></footer>`;

export function renderPage({ page, body, root, url, assets, guides, version, schema }) {
  const pageUrl = `${url}/${page.path}`;
  const image = `${url}/og/${page.og}.png`;
  const social = page.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${pageUrl}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta property="og:type" content="${page.path === "" ? "website" : "article"}">
<meta property="og:site_name" content="${SITE.name}">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${pageUrl}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(page.heading)}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${schema}</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
${social}
<meta name="theme-color" content="#F5F3EF">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${root}icon-180.png">
<link rel="manifest" href="${root}site.webmanifest">
<link rel="preload" href="${root}${assets}/fonts/bricolage.woff2" as="font" type="font/woff2" crossorigin>
${page.preload ? `<link rel="preload" href="${root}${page.preload}" as="image" fetchpriority="high">\n` : ""}<link rel="stylesheet" href="${root}${assets}/css/site.css">
<link rel="stylesheet" href="${root}${assets}/css/clean-controls.css">
<script src="${root}${assets}/js/clean-controls.js" defer></script>
<script type="module" src="${root}${assets}/js/common.js"></script>
${(page.scripts ?? []).map((s) => `<script type="module" src="${root}${assets}/js/${s}"></script>`).join("\n")}
</head>
<body data-root="${root}" class="page-${page.layout ?? "home"}">
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap"><a class="logo" href="${root}"><i></i>live-avatar-sdk</a><nav aria-label="Main">${nav(page, root)}</nav><a class="gh" href="${SITE.repo}">GitHub</a><a class="btn pri" href="${root}docs/">Get started</a></div></header>
<main id="main">
${body}
</main>
${footer(root, guides, version)}
</body>
</html>
`;
}
