import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const LIMIT_BYTES = 61440;
const FORBIDDEN = ["tasks-vision", "fflate"];
// The playground serves packages/avatars and local fixtures in dev only; none of it may ship in dist.
const DEV_ONLY = /(^|[\\/])catalog\.json$|\.(webp|png|wav|webm)$/i;
const STATIC_IMPORT = /\b(?:import|export)\b[^"'();]*?["'](\.{1,2}\/[^"']+)["']/g;

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
const entry = resolve(dist, "index.js");

function staticGraph(start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    if (!existsSync(file)) throw new Error(`missing build output: ${file}`);
    seen.add(file);
    const code = readFileSync(file, "utf8");
    for (const match of code.matchAll(STATIC_IMPORT)) queue.push(resolve(dirname(file), match[1]));
  }
  return [...seen];
}

const files = staticGraph(entry);
const offenders = files.flatMap((file) => {
  const code = readFileSync(file, "utf8");
  return FORBIDDEN.filter((word) => code.includes(word)).map((word) => `${file} contains "${word}"`);
});
// React Server Components need the directive on the React entry only; other entries must stay usable from server code.
const USE_CLIENT = /^\s*["']use client["'];?/;
const directiveErrors = readdirSync(dist)
  .filter((name) => name.endsWith(".js"))
  .flatMap((name) => {
    const hasDirective = USE_CLIENT.test(readFileSync(resolve(dist, name), "utf8"));
    if (name === "react.js" && !hasDirective) return ["dist/react.js must start with \"use client\""];
    if (name !== "react.js" && hasDirective) return [`dist/${name} must not start with "use client"`];
    return [];
  });
const leaked = readdirSync(dist, { recursive: true }).map(String).filter((name) => DEV_ONLY.test(name));
const gzipBytes = files.reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);

process.stdout.write(`player entry: ${files.length} file(s), ${gzipBytes} bytes gzip (limit ${LIMIT_BYTES})\n`);
offenders.forEach((line) => process.stderr.write(`${line}\n`));
leaked.forEach((name) => process.stderr.write(`dist must not contain dev-only asset: ${name}\n`));
directiveErrors.forEach((line) => process.stderr.write(`${line}\n`));
const failed = offenders.length > 0 || leaked.length > 0 || directiveErrors.length > 0 || gzipBytes > LIMIT_BYTES;
if (failed) process.exit(1);
