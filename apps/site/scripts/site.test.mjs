import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { build } from "./build.mjs";
import { siteUrl } from "./config.mjs";

const URL_ROOT = "https://example.test/base";
let out;
let pages;

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const one = (html, re, what, file) => {
  const all = [...html.matchAll(re)];
  assert.equal(all.length, 1, `${file}: expected one ${what}, found ${all.length}`);
  return all[0][1];
};
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => {
  const data = JSON.parse(m[1]);
  return data["@graph"] ?? [data];
});
const pageUrl = (file) => `${URL_ROOT}/${file.replace(/index\.html$/, "")}`;
const indexable = () => pages.filter((p) => p.file !== "404.html");

before(async () => {
  out = mkdtempSync(join(tmpdir(), "live-avatar-site-"));
  await build({ outDir: out, url: URL_ROOT });
  pages = walk(out).filter((f) => f.endsWith(".html"))
    .map((f) => ({ path: f, file: relative(out, f).replace(/\\/g, "/"), html: readFileSync(f, "utf8") }));
});
after(() => rmSync(out, { recursive: true, force: true }));

describe("head tags", () => {
  test("gives every page one unique title of 10 to 60 characters", () => {
    const titles = pages.map((p) => one(p.html, /<title>([^<]*)<\/title>/g, "title", p.file));
    titles.forEach((t, i) => assert.ok(t.length >= 10 && t.length <= 60, `${pages[i].file}: "${t}" is ${t.length}`));
    assert.equal(new Set(titles).size, titles.length);
  });

  test("gives every page one unique description of 70 to 160 characters", () => {
    const all = pages.map((p) => one(p.html, /<meta name="description" content="([^"]*)"/g, "description", p.file));
    all.forEach((d, i) => assert.ok(d.length >= 70 && d.length <= 160, `${pages[i].file}: ${d.length}`));
    assert.equal(new Set(all).size, all.length);
  });

  test("points canonical and og:url at the page's own address", () => {
    for (const p of indexable()) {
      assert.equal(one(p.html, /<link rel="canonical" href="([^"]*)"/g, "canonical", p.file), pageUrl(p.file));
      assert.equal(one(p.html, /<meta property="og:url" content="([^"]*)"/g, "og:url", p.file), pageUrl(p.file));
    }
  });

  test("ships a 1200x630 share image for every page", () => {
    for (const p of indexable()) {
      const src = one(p.html, /<meta property="og:image" content="([^"]*)"/g, "og:image", p.file);
      const file = join(out, src.replace(`${URL_ROOT}/`, ""));
      assert.ok(existsSync(file), `${p.file}: missing ${src}`);
      const bytes = readFileSync(file);
      assert.equal(bytes.subarray(1, 4).toString(), "PNG");
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
    }
  });

  test("keeps the 404 page out of the index", () => {
    const page = pages.find((p) => p.file === "404.html");
    assert.match(page.html, /<meta name="robots" content="noindex/);
  });
});

describe("content", () => {
  test("has exactly one h1 and never skips a heading level", () => {
    for (const p of pages) {
      const levels = [...p.html.matchAll(/<h([1-6])[\s>]/g)].map((m) => +m[1]);
      assert.equal(levels.filter((l) => l === 1).length, 1, `${p.file}: h1 count`);
      levels.reduce((prev, l) => (assert.ok(l <= prev + 1, `${p.file}: h${prev} then h${l}`), l), 0);
    }
  });

  test("gives every image alt text and dimensions", () => {
    for (const p of pages) for (const [tag] of p.html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(tag, /\balt="/, `${p.file}: ${tag}`);
      assert.match(tag, /\bwidth="\d+" height="\d+"/, `${p.file}: ${tag}`);
    }
  });

  test("resolves every internal link, asset and anchor", () => {
    for (const p of pages) for (const [, ref] of p.html.replace(/data-copy='[^']*'/g, "").matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:)/.test(ref)) continue;
      const [path, hash] = ref.split("#");
      const clean = path.split("?")[0];
      // 404.html is served from any depth, so its links are absolute under the site's base path.
      const base = clean.startsWith("/base/") ? join(out, clean.slice(6)) : resolve(dirname(p.path), clean || p.path);
      const target = existsSync(base) && statSync(base).isDirectory() ? join(base, "index.html") : base;
      assert.ok(existsSync(target), `${p.file}: broken ${ref}`);
      if (hash) assert.match(readFileSync(target, "utf8"), new RegExp(`id="${hash}"`), `${p.file}: no anchor ${ref}`);
    }
  });

  test("links to every page from another page", () => {
    const linked = new Set(pages.flatMap((p) => [...p.html.matchAll(/<a\b[^>]*\bhref="([^"#]+)/g)]
      .filter(([, h]) => !/^https?:/.test(h)).map(([, h]) => resolve(dirname(p.path), h))));
    for (const p of indexable()) assert.ok(linked.has(dirname(p.path)), `${p.file} is an orphan`);
  });

  test("says nothing the product does not do, and keeps house style", () => {
    for (const p of pages) {
      assert.doesNotMatch(p.html, /\u2014|\bclay\b|Rocky|studio\.html|upload(ing)? (a|your) photo|Drop a photo/i, p.file);
      assert.doesNotMatch(p.html, /\{\{|undefined/, p.file);
    }
  });

  test("loads no third-party script, style or font", () => {
    for (const p of pages) assert.doesNotMatch(p.html, /<(script|link rel="(stylesheet|preload|preconnect)")[^>]*(src|href)="https?:/, p.file);
  });

  test("lists all 77 avatars as plain HTML", () => {
    const page = pages.find((p) => p.file === "avatars/index.html");
    assert.equal(new Set([...page.html.matchAll(/data-id="((?:real|stylized)-[a-z]{2}-[fm]-\d+)"/g)].map((m) => m[1])).size, 77);
  });
});

describe("structured data", () => {
  test("parses everywhere, with breadcrumbs on inner pages", () => {
    for (const p of indexable()) {
      const types = jsonLd(p.html).map((n) => n["@type"]);
      assert.ok(types.length, p.file);
      if (p.file !== "index.html") assert.ok(types.includes("BreadcrumbList"), p.file);
    }
  });

  test("marks up only questions the reader can see", () => {
    for (const p of pages) for (const faq of jsonLd(p.html).filter((n) => n["@type"] === "FAQPage"))
      for (const q of faq.mainEntity) assert.ok(p.html.includes(`<summary>${q.name}</summary>`), `${p.file}: ${q.name}`);
  });

  test("describes the software on the home page without invented ratings", () => {
    const home = pages.find((p) => p.file === "index.html");
    assert.ok(jsonLd(home.html).some((n) => n["@type"] === "SoftwareApplication" && n.license && n.sameAs.length));
    for (const p of pages) assert.doesNotMatch(p.html, /aggregateRating|"Review"/, p.file);
  });
});

describe("discovery files", () => {
  test("lists exactly the indexable pages in the sitemap, with real dates", () => {
    const xml = readFileSync(join(out, "sitemap.xml"), "utf8");
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
    assert.deepEqual(locs, indexable().map((p) => pageUrl(p.file)).sort());
    assert.equal([...xml.matchAll(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g)].length, locs.length);
  });

  test("names the sitemap in robots.txt and blocks no crawler", () => {
    const txt = readFileSync(join(out, "robots.txt"), "utf8");
    assert.match(txt, new RegExp(`Sitemap: ${URL_ROOT}/sitemap.xml`));
    assert.doesNotMatch(txt, /Disallow: \//);
  });

  test("links every indexable page from llms.txt", () => {
    const txt = readFileSync(join(out, "llms.txt"), "utf8");
    for (const p of indexable()) assert.ok(txt.includes(`(${pageUrl(p.file)})`), p.file);
  });
});

describe("site address", () => {
  test("prefers SITE_URL and drops a trailing slash", () => assert.equal(siteUrl({ SITE_URL: "https://a.dev/" }), "https://a.dev"));
  test("falls back to the host's production address", () =>
    assert.equal(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "x.vercel.app" }), "https://x.vercel.app"));
  test("refuses an address without a scheme", () => assert.throws(() => siteUrl({ SITE_URL: "a.dev" }), /https/));
});

describe("page shell", () => {
  test("gives no body a class the stylesheet lays out as a grid or flex block", () => {
    const css = readFileSync(new URL("../assets/css/site.css", import.meta.url), "utf8");
    for (const p of pages) {
      const name = one(p.html, /<body [^>]*class="([^"]+)"/g, "body class", p.file);
      assert.doesNotMatch(css, new RegExp(`(^|[},\\s])\\.${name}\\{[^}]*display:`), `${p.file}: .${name}`);
    }
  });
  test("has no inline event handler, so the security policy can block them", () => {
    for (const p of pages) assert.doesNotMatch(p.html, /<[a-z][^>]*\son[a-z]+="/, p.file);
  });
  test("names only avatars that exist, with a still that matches", async () => {
    const { listAvatars } = await import("../../../packages/sdk/dist/index.js");
    const known = new Set(listAvatars().map((a) => a.id));
    for (const p of pages) {
      for (const [id] of p.html.matchAll(/\b(?:real|stylized)-[a-z]{2}-[fm]-\d+/g)) assert.ok(known.has(id), `${p.file}: unknown avatar ${id}`);
      for (const [, id, still] of p.html.matchAll(/data-id="(?:real|stylized)-([a-z]{2}-[fm]-\d+)"[^>]*>\s*<img src="[^"]*realistic\/([^/]+)\//g)) assert.equal(still, id, p.file);
    }
  });
});
