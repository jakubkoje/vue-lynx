import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pluginVueLynxVite } from "vue-lynx/plugin/vite";

const exampleName = path.basename(path.dirname(fileURLToPath(import.meta.url)));

export default defineConfig({
  plugins: [
    pluginVueLynxVite({
      entry: {
        ImageCard: "./src/ImageCard/index.ts",
        LikeCard: "./src/LikeCard/index.ts",
        GalleryList: "./src/GalleryList/index.ts",
        GalleryAutoScroll: "./src/GalleryAutoScroll/index.ts",
        GalleryScrollbar: "./src/GalleryScrollbar/index.ts",
        GalleryScrollbarCompare: "./src/GalleryScrollbarCompare/index.ts",
        GalleryComplete: "./src/GalleryComplete/index.ts",
      },
      filename: "[name].lynx.bundle",
      assetPrefix: `https://vue.lynxjs.org/examples/${exampleName}/dist/`,
      optionsApi: false,
      enableCSSSelector: true,
    }),
  ],
});
