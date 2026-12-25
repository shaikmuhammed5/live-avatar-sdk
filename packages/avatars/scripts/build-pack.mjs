import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { shouldCommit } from "./commit-policy.mjs";
import { framingProblem } from "./framing.mjs";
import { categoryOf } from "./categories.mjs";
import { compareIds, displayName, parseId } from "./naming.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACK = resolve(HERE, "..");
const SDK_PACKAGE = resolve(PACK, "..", "sdk", "package.json");
const SOURCE_DIR = join(PACK, "source", "realistic");
const OUT_DIR = join(PACK, "realistic");
const OUT_CATALOG = join(PACK, "catalog.json");
const TMP_DIR = join(PACK, ".pack-tmp");
const TMP_OUT = join(TMP_DIR, "realistic");
const TMP_CATALOG = join(TMP_DIR, "catalog.json");
const PORT = 5190;
const MAX_FAILURES = 6;
const PER_AVATAR_TIMEOUT_MS = 180_000;
const CHROMIUM_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

// Vite and Playwright are devDependencies of the sdk package; resolve them from there.
const sdkRequire = createRequire(SDK_PACKAGE);
const { createServer } = await import(pathToFileURL(sdkRequire.resolve("vite")).href);
const { chromium } = sdkRequire("playwright");

const running = { server: undefined, browser: undefined };

function sheetPath() {
  const flag = process.argv.indexOf("--sheet");
  const fromFlag = flag >= 0 ? process.argv[flag + 1] : undefined;
  const path = fromFlag ?? process.env.PACK_SHEET_OUT;
  // pnpm --filter runs this from the package folder; resolve against where the command was typed.
  return path ? resolve(process.env.INIT_CWD ?? process.cwd(), path) : undefined;
}

function listPortraits() {
  return readdirSync(SOURCE_DIR)
    .filter((f) => f.endsWith(".webp"))
    .map((f) => basename(f, ".webp"))
    .sort();
}

async function startServer() {
  const server = await createServer({
    root: join(HERE, "build-page"),
    configFile: false,
    logLevel: "warn",
    worker: { format: "es" },
    server: { port: PORT, strictPort: true },
  });
  await server.listen();
  return server;
}

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on("pageerror", (e) => console.error(`  [page error] ${e.message}`));
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => globalThis.__ready === true, null, { timeout: 60_000 });
  return page;
}

async function buildOne(page, id, seq) {
  await page.locator("#name").fill(displayName(id));
  await page.locator("#file").setInputFiles(join(SOURCE_DIR, `${id}.webp`));
  await page.waitForFunction((n) => globalThis.__seq === n, seq, { timeout: PER_AVATAR_TIMEOUT_MS });
  return page.evaluate(() => globalThis.__result);
}

const mimeOf = (ext) => (ext === "webp" ? "image/webp" : "image/png");

async function writeThumb(page, dir, base64, mime) {
  const thumb = await page.evaluate(([b, m]) => globalThis.__renderThumb(b, m), [base64, mime]);
  writeFileSync(join(dir, "thumb.webp"), Buffer.from(thumb, "base64"));
}

async function writeAvatar(page, id, result) {
  const dir = join(TMP_OUT, id);
  mkdirSync(dir, { recursive: true });
  const manifest = { ...result.manifest, image: `avatar.${result.ext}` };
  writeFileSync(join(dir, "avatar.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, `avatar.${result.ext}`), Buffer.from(result.imageBase64, "base64"));
  await writeThumb(page, dir, result.imageBase64, mimeOf(result.ext));
}

// Adds thumb.webp to an already-built pack in place, without re-running the face pipeline.
async function thumbsOnly(page) {
  const ids = readdirSync(OUT_DIR).filter((id) => existsSync(join(OUT_DIR, id, "avatar.json")));
  for (const id of ids) {
    const dir = join(OUT_DIR, id);
    const { image } = JSON.parse(readFileSync(join(dir, "avatar.json"), "utf8"));
    await writeThumb(page, dir, readFileSync(join(dir, image)).toString("base64"), mimeOf(image.split(".").pop()));
  }
  console.log(`wrote ${ids.length} thumbnails`);
}

// A timeout or page crash fails that avatar only; a fresh page keeps the sequence counter in sync.
async function attempt(session, id) {
  try {
    return await buildOne(session.page, id, ++session.seq);
  } catch (cause) {
    await session.page.close().catch(() => undefined);
    session.page = await openPage(running.browser);
    session.seq = 0;
    return { ok: false, error: cause instanceof Error ? cause.message.split("\n")[0] : String(cause) };
  }
}

async function buildAll(session, ids) {
  const built = [];
  const failed = [];
  for (const id of ids) {
    const started = Date.now();
    const raw = await attempt(session, id);
    const framing = raw.ok ? framingProblem({ bottomGap: raw.bottomGap ?? 0, sideCut: raw.sideCut }) : undefined;
    const result = framing ? { ok: false, error: framing } : raw;
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    if (result.ok) {
      await writeAvatar(session.page, id, result);
      built.push({ id, mime: mimeOf(result.ext), base64: result.imageBase64 });
      console.log(`ok   ${id} (${secs}s)`);
    } else {
      const reason = result.reasons?.join(",") ?? result.error ?? "unknown";
      failed.push({ id, reason });
      console.log(`FAIL ${id}: ${reason} (${secs}s)`);
    }
  }
  return { built, failed };
}

async function writeSheet(page, built, path) {
  const dataUrl = await page.evaluate((items) => globalThis.__renderSheet(items), built);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(dataUrl.split(",")[1], "base64"));
  console.log(`contact sheet: ${path}`);
}

function stylizedIds() {
  const file = join(PACK, "source", "stylized.json");
  return new Set(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).stylized : []);
}

function writeCatalog(built) {
  const stylized = stylizedIds();
  const avatars = built
    .map((b) => ({ ...parseId(b.id), category: categoryOf(b.id, stylized) }))
    .sort((a, b) => compareIds(a.id, b.id));
  writeFileSync(TMP_CATALOG, `${JSON.stringify({ version: 1, avatars }, null, 2)}\n`);
}

function swapIntoPlace() {
  rmSync(OUT_DIR, { recursive: true, force: true });
  rmSync(OUT_CATALOG, { force: true });
  renameSync(TMP_OUT, OUT_DIR);
  renameSync(TMP_CATALOG, OUT_CATALOG);
}

async function cleanup() {
  await running.browser?.close().catch(() => undefined);
  await running.server?.close().catch(() => undefined);
  rmSync(TMP_DIR, { recursive: true, force: true });
}

process.on("SIGINT", () => {
  console.error("interrupted, existing pack left untouched");
  cleanup().finally(() => process.exit(130));
});

async function main() {
  const started = Date.now();
  const ids = listPortraits();
  rmSync(TMP_DIR, { recursive: true, force: true });
  mkdirSync(TMP_OUT, { recursive: true });
  try {
    running.server = await startServer();
    running.browser = await chromium.launch({ args: CHROMIUM_ARGS });
    const session = { page: await openPage(running.browser), seq: 0 };
    if (process.argv.includes("--thumbs-only")) {
      await thumbsOnly(session.page);
      return;
    }
    const { built, failed } = await buildAll(session, ids);
    console.log(`built ${built.length}/${ids.length}, failed ${failed.length}, ${((Date.now() - started) / 1000).toFixed(0)}s`);
    failed.forEach((f) => console.log(`  rejected ${f.id}: ${f.reason}`));
    if (!shouldCommit(built.length, ids.length, MAX_FAILURES)) {
      console.error("too many failures, existing pack left untouched");
      process.exitCode = 1;
      return;
    }
    writeCatalog(built);
    swapIntoPlace();
    const sheet = sheetPath();
    if (sheet) await writeSheet(session.page, built, sheet);
  } finally {
    await cleanup();
  }
}

await main();
