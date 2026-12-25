import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Converts SAPI VisemeReached events to Azure viseme JSON (offsets in 100 ns ticks).
 * SAPI's AudioPosition runs about 1.3x late against the WAV, while the summed Durations match
 * its length exactly, so each offset is the running sum of the earlier durations.
 * @param {{ events: ReadonlyArray<{ visemeId: number, dur: number }> }} raw
 * @returns {Array<{ visemeId: number, audioOffset: number }>}
 */
export function sapiToAzure(raw) {
  const starts = raw.events.reduce((acc, e, i) => [...acc, i === 0 ? 0 : acc[i - 1] + raw.events[i - 1].dur], []);
  return raw.events.map((e, i) => ({ visemeId: e.visemeId, audioOffset: starts[i] }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [inPath, outPath] = process.argv.slice(2);
  if (!inPath || !outPath) {
    process.stderr.write("usage: node sapi-to-azure.mjs <sapi-raw.json> <visemes-azure.json>\n");
    process.exit(1);
  }
  const visemes = sapiToAzure(JSON.parse(readFileSync(inPath, "utf8")));
  writeFileSync(outPath, JSON.stringify(visemes));
  const end = visemes.length ? (visemes.at(-1).audioOffset / 1e7).toFixed(3) : "0";
  process.stdout.write(`wrote ${visemes.length} visemes to ${outPath} (last starts at ${end} s)\n`);
}
