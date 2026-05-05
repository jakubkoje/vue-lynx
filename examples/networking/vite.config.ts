import { defineConfig } from "vite";
import { pluginVueLynxVite } from "vue-lynx/plugin/vite";

export default defineConfig({
  plugins: [
    pluginVueLynxVite({
      entry: "./src/index.ts",
      optionsApi: false,
      enableCSSSelector: true,
    }),
  ],
});
