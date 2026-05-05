import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  publicDir: "docs/public",
  build: {
    outDir: "doc_build",
    emptyOutDir: true,
  },
});
