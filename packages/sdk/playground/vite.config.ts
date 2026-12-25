import { resolve } from "node:path";
import { defineConfig, searchForWorkspaceRoot } from "vite";

// Dev-only page: the starter pack is served from packages/avatars in place, never copied into the SDK dist.
const avatars = resolve(import.meta.dirname, "../../avatars");

export default defineConfig({
  server: {
    port: 5180,
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(import.meta.dirname), avatars] },
  },
  define: { __AVATARS_BASE__: JSON.stringify(`/@fs/${avatars.replace(/\\/g, "/")}/`) },
});
