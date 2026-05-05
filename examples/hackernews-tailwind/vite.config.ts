import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pluginVueLynxVite } from "vue-lynx/plugin/vite";

const exampleName = path.basename(path.dirname(fileURLToPath(import.meta.url)));

export default defineConfig({
  plugins: [
    pluginVueLynxVite({
      entry: "./src/index.ts",
      assetPrefix: `https://vue.lynxjs.org/examples/${exampleName}/dist/`,
      optionsApi: false,
      enableCSSInheritance: true,
      enableCSSInlineVariables: true,
      dev: {
        schema(url) {
          return `${url}?fullscreen=true`;
        },
      },
    }),
  ],
});
