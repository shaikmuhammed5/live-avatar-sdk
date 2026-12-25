export interface Snippets {
  readonly js: string;
  readonly html: string;
  readonly react: string;
}

export function snippets(id: string): Snippets {
  const value = JSON.stringify(id);
  return Object.freeze({
    js: [
      `import { createAvatar } from "live-avatar-sdk";`,
      ``,
      `// <div id="avatar"></div>`,
      `const container = document.getElementById("avatar")!;`,
      `await createAvatar({ container, avatar: ${value} });`,
    ].join("\n"),
    html: [
      `<script type="module">import "live-avatar-sdk/element";</script>`,
      ``,
      `<live-avatar src=${value}></live-avatar>`,
    ].join("\n"),
    react: [
      `import { LiveAvatar } from "live-avatar-sdk/react";`,
      ``,
      `export function Avatar() {`,
      `  return <LiveAvatar avatar=${value} />;`,
      `}`,
    ].join("\n"),
  });
}
