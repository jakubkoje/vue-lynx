import { defineConfig } from 'vite';

import { pluginVueLynx } from 'vue-lynx/plugin';

export default defineConfig({
  plugins: [
    pluginVueLynx({
      entry: './src/index.ts',
      optionsApi: false,
      enableCSSInlineVariables: true,
      enableCSSInheritance: true,
      dev: {
        schema(url) {
          // Open the page in LynxExplorer in full screen mode.
          return `${url}?fullscreen=true`;
        },
      },
    }),
  ],
});
