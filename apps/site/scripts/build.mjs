import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PAGE_ORDER, SITE, siteUrl } from "./config.mjs";
import { renderPage } from "./layout.mjs";
import { esc, renderCode, renderFaq, renderGallery } from "./markup.mjs";
import { structuredData } from "./schema.mjs";

export const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(APP, "../..");
const SDK = join(REPO, "packages/sdk");
const PACK = join(REPO, "packages/avatars");
const read = (file) => readFileSync(file, "utf8");
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();

function readPage(path) {
  const source = path === "404" ? "404.html" : path === "" ? "index.html" : `${path.slice(0, -1)}.html`;
  const text = read(join(APP, "pages", source));
  const front = /^<!--json\s*([\s\S]*?)-->\s*/.exec(text);
  if (!front) throw new Error(`pages/${source} has no front matter`);
  return { path, file: path === "404" ? "404.html" : `${path}index.html`, og: path === "" ? "home" : path.slice(0, -1).split("/").pop(), ...JSON.parse(front[1]), body: text.slice(front[0].length) };
}

export const readPages = () => PAGE_ORDER.map(readPage);

function sdkFiles() {
  const dist = join(SDK, "dist");
  if (!existsSync(join(dist, "index.js"))) throw new Error("Build the SDK first: pnpm --filter live-avatar-sdk build");
  return readdirSync(dist).filter((f) => f.endsWith(".js")).map((f) => join(dist, f));
}

/** One folder named by the hash of its contents, so it can be cached forever. */
function copyAssets(outDir) {
  const own = files(join(APP, "assets"));
  const sdk = sdkFiles();
  const hash = [...own, ...sdk].reduce((h, f) => h.update(readFileSync(f)), createHash("sha256")).digest("hex").slice(0, 10);
  const dir = `assets/${hash}`;
  cpSync(join(APP, "assets"), join(outDir, dir), { recursive: true });
  mkdirSync(join(outDir, dir, "sdk"), { recursive: true });
  sdk.forEach((f) => cpSync(f, join(outDir, dir, "sdk", f.split(/[\\/]/).pop())));
  return dir;
}

const sitemap = (pages, url) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `<url><loc>${url}/${p.path}</loc><lastmod>${p.updated}</lastmod></url>`).join("\n")}
</urlset>
`;

const robots = (url) => `# Search and AI answer crawlers are all welcome.
User-agent: *
Allow: /

Sitemap: ${url}/sitemap.xml
`;

const llms = (pages, url) => `# ${SITE.name}

> ${pages[0].description}

Install with \`npm install live-avatar-sdk\`. MIT licensed. Source: ${SITE.repo}

## Pages

${pages.map((p) => `- [${p.heading}](${url}/${p.path}): ${p.description}`).join("\n")}

## Packages

- [live-avatar-sdk on npm](${SITE.npm}): the SDK, with React, custom element and viseme entry points
- [live-avatar-avatars on npm](${SITE.npmAvatars}): the 77 built-in avatars
`;

const manifest = () => JSON.stringify({ name: SITE.name, short_name: "live-avatar", description: SITE.tagline, start_url: ".", display: "browser", background_color: "#F5F3EF", theme_color: "#F5F3EF", icons: [{ src: "icon-180.png", sizes: "180x180", type: "image/png" }, { src: "icon-512.png", sizes: "512x512", type: "image/png" }] }, null, 2);

export async function build({ outDir = join(APP, "dist"), url = siteUrl() } = {}) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const { version } = JSON.parse(read(join(SDK, "package.json")));
  const packDir = `avatar-files/${JSON.parse(read(join(PACK, "package.json"))).version}`;
  const assets = copyAssets(outDir);
  cpSync(join(PACK, "realistic"), join(outDir, packDir, "realistic"), { recursive: true });
  cpSync(join(APP, "public"), outDir, { recursive: true });
  const { listAvatars } = await import(pathToFileURL(join(SDK, "dist/index.js")).href);
  const pages = readPages();
  const guides = pages.filter((p) => p.path.startsWith("guides/") && p.path !== "guides/");
  for (const raw of pages) {
    const root = raw.path === "404" ? `${new URL(url).pathname.replace(/\/$/, "")}/` : "../".repeat(raw.path.split("/").length - 1) || "./";
    const fill = (s) => s.replaceAll("{{root}}", root).replaceAll("{{pack}}", packDir).replaceAll("{{version}}", version).replaceAll("{{assets}}", assets);
    const faq = raw.faq?.map(({ q, a }) => ({ q, a: fill(a) }));
    const page = { ...raw, faq, preload: raw.preload && fill(raw.preload) };
    const body = renderCode(fill(raw.body)
      .replace("{{faq}}", () => renderFaq(faq ?? []))
      .replace("{{gallery}}", () => renderGallery(listAvatars(), root, packDir))
      .replace("{{guides}}", () => guides.map((g) => `<li><a href="${root}${g.path}"><h2>${esc(g.heading)}</h2><p>${esc(g.description)}</p><span>${g.minutes} min read</span></a></li>`).join("\n"))
      .replace("{{byline}}", () => `<p class="byline">By <a href="${SITE.author.url}">${SITE.author.name}</a> · Updated <time datetime="${page.updated}">${new Date(`${page.updated}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}</time></p>`));
    const schema = structuredData({ page, url, pageUrl: `${url}/${page.path}`, image: `${url}/og/${page.og}.png`, version });
    const file = join(outDir, page.file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, renderPage({ page, body, root, url, assets, guides, version, schema }));
  }
  const listed = pages.filter((p) => !p.noindex);
  writeFileSync(join(outDir, "sitemap.xml"), sitemap(listed, url));
  writeFileSync(join(outDir, "robots.txt"), robots(url));
  writeFileSync(join(outDir, "llms.txt"), llms(listed, url));
  writeFileSync(join(outDir, "site.webmanifest"), manifest());
  return { outDir, url, pages: pages.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await build();
  console.log(`Built ${result.pages} pages for ${result.url}`);
  if (result.url.startsWith("http://localhost")) console.warn("SITE_URL is not set: canonical links and the sitemap point at localhost. Set it before you deploy.");
}
