import { resolve } from "node:path";
import { searchForWorkspaceRoot, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

const sdk = resolve(import.meta.dirname, "../../packages/sdk/src");
// Dev serves the avatar pack in place; a build loads it from the CDN (or VITE_AVATAR_BASE).
const avatars = resolve(import.meta.dirname, "../../packages/avatars");
const elementEntry = resolve(sdk, "element/index.ts");

// The SDK's package.json marks only dist/element.js as side-effectful, so aliasing to source would let the
// build drop the <live-avatar> registration. Keep it.
const keepElementRegistration: Plugin = {
  name: "keep-element-registration",
  transform: (code, id) => (resolve(id.split("?")[0] ?? id) === elementEntry ? { code, moduleSideEffects: true } : null),
};

export default defineConfig(({ command }) => ({
  plugins: [keepElementRegistration],
  resolve: {
    alias: [
      { find: /^live-avatar-sdk\/element$/, replacement: elementEntry },
      { find: /^live-avatar-sdk$/, replacement: resolve(sdk, "index.ts") },
    ],
  },
  server: {
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(import.meta.dirname), avatars] },
  },
  define: {
    __DEV_AVATAR_BASE__: JSON.stringify(command === "serve" ? `/@fs/${avatars.replace(/\\/g, "/")}/` : ""),
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
}));
