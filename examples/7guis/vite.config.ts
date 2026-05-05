import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pluginVueLynxVite } from "vue-lynx/plugin/vite";

const exampleName = path.basename(path.dirname(fileURLToPath(import.meta.url)));

export default defineConfig({
  plugins: [
    pluginVueLynxVite({
      entry: {
        counter: "./src/counter/index.ts",
        "temperature-converter": "./src/temperature-converter/index.ts",
        "flight-booker": "./src/flight-booker/index.ts",
        timer: "./src/timer/index.ts",
        crud: "./src/crud/index.ts",
        "circle-drawer": "./src/circle-drawer/index.ts",
        cells: "./src/cells/index.ts",
      },
      filename: "[name].lynx.bundle",
      assetPrefix: `https://vue.lynxjs.org/examples/${exampleName}/dist/`,
      optionsApi: false,
    }),
  ],
});
