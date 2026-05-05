import { defineConfig } from "vite";
import { pluginVueLynxVite } from "vue-lynx/plugin/vite";

export default defineConfig({
  plugins: [
    pluginVueLynxVite({
      entry: "./src/index.ts",
      filename: "main.lynx.bundle",
      assetPrefix: "https://vue.lynxjs.org/examples/hello-world/dist/",
      optionsApi: false,
    }),
  ],
});
