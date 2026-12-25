import { resolve } from "node:path";
import { defineConfig } from "vite";

const entries = {
  index: resolve(import.meta.dirname, "src/index.ts"),
  react: resolve(import.meta.dirname, "src/react/index.tsx"),
  element: resolve(import.meta.dirname, "src/element/index.ts"),
  visemes: resolve(import.meta.dirname, "src/visemes/index.ts"),
};

export default defineConfig({
  build: {
    target: "es2022",
    sourcemap: true,
    minify: true,
    lib: { entry: entries, formats: ["es"] },
    rollupOptions: {
      external: ["react", "react/jsx-runtime", "@mediapipe/tasks-vision", "fflate"],
      // React Server Components: only the React entry is a client module.
      output: { banner: (chunk) => (chunk.isEntry && chunk.name === "react" ? '"use client";' : "") },
    },
  },
});
