import { describe, expect, it } from "vitest";
import { snippets } from "./snippets";

describe("snippets", () => {
  const s = snippets("as-f-4");

  it("builds the React snippet around the id", () => {
    expect(s.react).toContain('import { LiveAvatar } from "live-avatar-sdk/react";');
    expect(s.react).toContain('avatar="as-f-4"');
    expect(s.react).toContain('<LiveAvatar avatar="as-f-4" />');
  });

  it("builds the JS snippet around the id", () => {
    expect(s.js).toContain('import { createAvatar } from "live-avatar-sdk";');
    expect(s.js).toContain('await createAvatar({ container, avatar: "as-f-4" });');
  });

  it("shows the container element in the JS snippet and types it as non-null for strict TS", () => {
    expect(s.js).toContain('// <div id="avatar"></div>');
    expect(s.js).toContain('const container = document.getElementById("avatar")!;');
    expect(s.js).not.toMatch(/getElementById\("avatar"\);/);
  });

  it("builds the HTML snippet around the id", () => {
    expect(s.html).toContain('<script type="module">import "live-avatar-sdk/element";</script>');
    expect(s.html).toContain('<live-avatar src="as-f-4"></live-avatar>');
  });

  it("never mentions avatarBase or other options", () => {
    for (const code of [s.js, s.html, s.react]) {
      expect(code).not.toContain("avatarBase");
      expect(code).not.toContain("avatar-base");
      expect(code).not.toMatch(/renderer|size/);
    }
  });

  it("uses only the given id", () => {
    const other = snippets("eu-m-2");
    for (const code of [other.js, other.html, other.react]) {
      expect(code).toContain("eu-m-2");
      expect(code).not.toContain("as-f-4");
    }
  });
});
