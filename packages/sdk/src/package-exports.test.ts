import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name: string): string => readFileSync(join(ROOT, name), "utf8");

describe("published entry points", () => {
  it("exports only the player, react, element and visemes entries", () => {
    const pkg = JSON.parse(read("package.json")) as { exports: Record<string, unknown> };
    expect(Object.keys(pkg.exports)).toEqual([".", "./react", "./element", "./visemes"]);
  });

  it("does not build a create entry", () => {
    const config = read("vite.config.ts");
    const entriesBlock = /const entries = \{([\s\S]*?)\};/.exec(config)?.[1] ?? "";
    const names = [...entriesBlock.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
    expect(names).toEqual(["index", "react", "element", "visemes"]);
    expect(names.some((name) => name?.includes("create"))).toBe(false);
  });
});
