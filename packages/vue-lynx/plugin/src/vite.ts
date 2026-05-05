// Copyright 2026 Xuan Huang (huxpro). All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { cssChunksToMap, csstree } from "@lynx-js/css-serializer";
import { transformReactLynxSync } from "@lynx-js/react/transform";
import { getEncodeMode } from "@lynx-js/tasm";
import color from "picocolors";
import { renderUnicodeCompact } from "uqr";
import {
  build,
  normalizePath,
  type Plugin,
  type ResolvedConfig,
  type Rollup,
  type UserConfig,
  type ViteDevServer,
} from "vite";

import {
  extractLocalImports,
  extractRegistrations,
} from "./loaders/worklet-utils.js";
import {
  createAppService,
  wrapBackgroundRuntime,
} from "./vite-runtime-wrapper.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const vueLynxRoot = path.resolve(dirname, "../..");
const require = createRequire(import.meta.url);
const reactWorkletRuntimePath = require.resolve(
  "@lynx-js/react/worklet-runtime"
);

const BG_ENTRY_ID = "virtual:vue-lynx/background-entry";
const RESOLVED_BG_ENTRY_ID = `\0${BG_ENTRY_ID}`;
const MT_ENTRY_ID = "virtual:vue-lynx/main-thread-entry";
const RESOLVED_MT_ENTRY_ID = `\0${MT_ENTRY_ID}`;
const DEV_CLIENT_ID = "virtual:vue-lynx/dev-client";
const RESOLVED_DEV_CLIENT_ID = `\0${DEV_CLIENT_ID}`;
const BACKGROUND_MODULE_ID = "/background.js";
const STATUS_PATH = "/__vue_lynx_vite/status.json";
const WEB_PREVIEW_PATH = "/__web_preview";
const WEB_PREVIEW_STATIC_PREFIX = `${WEB_PREVIEW_PATH}/static/`;
const webCoreClientProdPath = require.resolve("@lynx-js/web-core/client.prod.js");
const webCoreClientProdRoot = path.resolve(
  path.dirname(webCoreClientProdPath),
  "../.."
);

export type PluginVueLynxViteEntry = string | Record<string, string>;

export interface PluginVueLynxViteOptions {
  entry?: PluginVueLynxViteEntry;
  filename?: string;
  webFilename?: string;
  assetPrefix?: string;
  templateDebugUrl?: string;
  targetSdkVersion?: string;
  enableCSSSelector?: boolean;
  enableCSSInvalidation?: boolean;
  enableCSSInheritance?: boolean;
  customCSSInheritanceList?: string[];
  enableCSSInlineVariables?: boolean;
  debugInfoOutside?: boolean;
  optionsApi?: boolean;
  prodDevtools?: boolean;
  autoPixelUnit?: boolean;
  dev?: {
    liveReload?: boolean;
    pollInterval?: number;
    printUrls?: boolean;
    qrcode?: boolean;
    schema?: (url: string) => string | Record<string, string>;
  };
}

export function pluginVueLynxVite(
  options: PluginVueLynxViteOptions = {}
): Plugin[] {
  const {
    optionsApi = true,
    prodDevtools = false,
    autoPixelUnit = true,
  } = options;

  return [
    vue({
      template: {
        compilerOptions: {
          isNativeTag: () => true,
          whitespace: "condense",
          hoistStatic: false,
        },
      },
    }),
    vueLynxViteCore({
      ...options,
      optionsApi,
      prodDevtools,
      autoPixelUnit,
    }),
  ];
}

export const pluginVueLynx: typeof pluginVueLynxVite = pluginVueLynxVite;

function vueLynxViteCore(
  options: Required<
    Pick<
      PluginVueLynxViteOptions,
      "optionsApi" | "prodDevtools" | "autoPixelUnit"
    >
  > &
    PluginVueLynxViteOptions
): Plugin {
  let config: ResolvedConfig;
  let entries: ResolvedEntry[];
  let devState: DevBundleState | undefined;

  return {
    name: "lynx:vue-vite",
    enforce: "post",

    config(userConfig, { command }): UserConfig {
      const input = userConfig.build?.rollupOptions?.input;
      return {
        ...(options.assetPrefix ? { base: options.assetPrefix } : {}),
        resolve: {
          alias: vueLynxAliases(),
        },
        define: vueLynxDefines(options, command === "serve"),
        ...(command === "build"
          ? {
              build: {
                target: "es2019",
                cssCodeSplit: false,
                rollupOptions: {
                  input: input ?? RESOLVED_BG_ENTRY_ID,
                  output: {
                    codeSplitting: false,
                    entryFileNames: ".vite-lynx/background.js",
                    chunkFileNames: ".vite-lynx/[name].js",
                    assetFileNames: ".vite-lynx/[name][extname]",
                  },
                },
              },
            }
          : {}),
      };
    },

    configResolved(resolvedConfig): void {
      config = resolvedConfig;
      entries = resolveEntries(config.root, options.entry);
    },

    resolveId(id): string | undefined {
      if (id === BG_ENTRY_ID || id === RESOLVED_BG_ENTRY_ID) {
        return RESOLVED_BG_ENTRY_ID;
      }
      if (id === DEV_CLIENT_ID || id === RESOLVED_DEV_CLIENT_ID) {
        return RESOLVED_DEV_CLIENT_ID;
      }
      return undefined;
    },

    load(id): string | undefined {
      if (id === RESOLVED_DEV_CLIENT_ID) {
        return createDevClientCode("", options.dev?.pollInterval ?? 500);
      }
      if (id !== RESOLVED_BG_ENTRY_ID) return undefined;
      return createBackgroundEntry(
        entries[0]!.file,
        options.dev?.liveReload !== false
      );
    },

    transform: {
      filter: {
        id: /\.[cm]?[jt]sx?(?:\?.*)?$|\.vue(?:\?.*)?$/,
      },
      handler(code, id) {
        if (
          !isFilesystemModule(id) ||
          isDependency(id) ||
          !hasMainThreadDirective(code)
        ) {
          return null;
        }

        const result = transformReactLynxSync(code, {
          pluginName: "vue:vite-worklet",
          filename: cleanId(id),
          sourcemap: false,
          cssScope: false,
          shake: false,
          compat: false,
          refresh: false,
          defineDCE: false,
          directiveDCE: false,
          worklet: {
            target: "JS",
            filename: cleanId(id),
            runtimePkg: "vue-lynx",
          },
        });

        if (result.errors.length > 0) {
          for (const error of result.errors) {
            this.error(
              `[vue-lynx/vite] background worklet transform: ${error.text}`
            );
          }
        }

        return { code: result.code, map: null };
      },
    },

    async generateBundle(_outputOptions, bundle): Promise<void> {
      for (const key of Object.keys(bundle)) {
        delete bundle[key];
      }

      const isMultiEntry = entries.length > 1;
      const emittedAssets = new Map<string, Rollup.OutputAsset>();

      for (const entry of entries) {
        const background = await buildBackgroundBundle(
          config,
          entry.file,
          options
        );
        const mainThreadCode = await buildMainThreadBundle(
          config,
          entry.file,
          options,
          false
        );
        const debugInfoFileName = getDebugInfoFilename(
          entry.name,
          isMultiEntry
        );
        const encoded = await encodeLynxBundle({
          backgroundCode: background.code,
          mainThreadCode,
          cssChunks: background.cssChunks,
          debugInfoFileName,
          isDev: false,
          options,
        });

        this.emitFile({
          type: "asset",
          fileName: getBundleFilename(options, entry.name, isMultiEntry),
          source: encoded.buffer,
        });

        this.emitFile({
          type: "asset",
          fileName: getWebBundleFilename(options, entry.name, isMultiEntry),
          source: encoded.webBundle,
        });

        this.emitFile({
          type: "asset",
          fileName: getTasmFilename(entry.name, isMultiEntry),
          source: JSON.stringify(encoded.encodeOptions, null, 2),
        });

        if (encoded.debugInfo) {
          this.emitFile({
            type: "asset",
            fileName: debugInfoFileName,
            source: encoded.debugInfo,
          });
        }

        for (const asset of background.assets) {
          emittedAssets.set(asset.fileName, asset);
        }
      }

      for (const asset of emittedAssets.values()) {
        this.emitFile({
          type: "asset",
          fileName: asset.fileName,
          source: asset.source,
        });
      }
    },

    configureServer(server): void {
      devState = {
        dirty: true,
        hash: "",
        files: new Map(),
      };

      server.watcher.on("all", (_event, changedFile) => {
        if (shouldInvalidateForFile(changedFile, config.root)) {
          devState!.dirty = true;
          server.ws.send({ type: "full-reload" });
        }
      });

      server.httpServer?.once("listening", () => {
        if (options.dev?.printUrls === false) return;
        printDevUrls(server, getBundleFilenames(options, entries), options);
      });

      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !devState) {
          next();
          return;
        }

        const requestUrl = new URL(req.url, getRequestBaseUrl(req, server));
        const pathname = stripBasePath(requestUrl.pathname, config.base);
        const bundleFilenames = new Set(getBundleFilenames(options, entries));

        try {
          if (pathname.startsWith(WEB_PREVIEW_STATIC_PREFIX)) {
            await serveWebPreviewStatic(pathname, res);
            return;
          }

          if (pathname === STATUS_PATH) {
            await ensureDevBundle(server, devState, entries, options, req);
            sendJson(res, {
              hash: devState.hash,
              dirty: devState.dirty,
              error: devState.error,
            });
            return;
          }

          if (pathname === WEB_PREVIEW_PATH) {
            await ensureDevBundle(server, devState, entries, options, req);
            const previewEntry = entries[0]!;
            const casename =
              requestUrl.searchParams.get("casename") ??
              getWebBundleFilename(
                options,
                previewEntry.name,
                entries.length > 1
              );
            const webBundleUrl = joinUrlPath(
              configBasePath(config.base),
              casename
            );
            const webPreviewUrl = joinUrlPath(
              configBasePath(config.base),
              WEB_PREVIEW_PATH.slice(1)
            );
            sendHtml(res, createWebPreviewHtml(webBundleUrl, webPreviewUrl));
            return;
          }

          if (bundleFilenames.has(pathname.replace(/^\//, ""))) {
            await ensureDevBundle(server, devState, entries, options, req);
            const file = devState.files.get(pathname.replace(/^\//, ""));
            if (!file) {
              sendText(res, 404, "Lynx bundle not found after build");
              return;
            }
            sendBuffer(res, file.source, "application/octet-stream");
            return;
          }

          if (pathname.startsWith("/.vite-lynx/")) {
            await ensureDevBundle(server, devState, entries, options, req);
          }

          const file = devState.files.get(pathname.replace(/^\//, ""));
          if (file) {
            sendBuffer(res, file.source, file.contentType);
            return;
          }
        } catch (error) {
          const message =
            error instanceof Error
              ? error.stack ?? error.message
              : String(error);
          devState.error = message;
          sendText(res, 500, message);
          return;
        }

        next();
      });
    },

    handleHotUpdate({ file, server }) {
      if (devState && shouldInvalidateForFile(file, config.root)) {
        devState.dirty = true;
        server.ws.send({ type: "full-reload" });
        return [];
      }
      return undefined;
    },
  };
}

interface DevFile {
  source: Buffer;
  contentType: string;
}

interface DevBundleState {
  dirty: boolean;
  hash: string;
  files: Map<string, DevFile>;
  building?: Promise<void>;
  error?: string;
}

interface ResolvedEntry {
  name: string;
  file: string;
}

function resolveEntries(
  root: string,
  entry: PluginVueLynxViteEntry | undefined
): ResolvedEntry[] {
  if (!entry) {
    return [{ name: "main", file: path.resolve(root, "./src/index.ts") }];
  }
  if (typeof entry === "string") {
    return [{ name: "main", file: path.resolve(root, entry) }];
  }

  return Object.entries(entry).map(([name, file]) => ({
    name,
    file: path.resolve(root, file),
  }));
}

async function ensureDevBundle(
  server: ViteDevServer,
  state: DevBundleState,
  entries: ResolvedEntry[],
  options: Required<
    Pick<
      PluginVueLynxViteOptions,
      "optionsApi" | "prodDevtools" | "autoPixelUnit"
    >
  > &
    PluginVueLynxViteOptions,
  req: { headers: { host?: string | undefined } }
): Promise<void> {
  const bundleFilenames = getBundleFilenames(options, entries);
  if (
    !state.dirty &&
    bundleFilenames.every((filename) => state.files.has(filename))
  ) {
    return;
  }
  if (state.building) return state.building;

  state.building = (async () => {
    const requestBaseUrl = getRequestBaseUrl(req, server);
    const statusUrl = new URL(
      joinUrlPath(configBasePath(server.config.base), STATUS_PATH.slice(1)),
      requestBaseUrl
    ).toString();
    const files = new Map<string, DevFile>();
    const hash = createHash("sha256");
    const isMultiEntry = entries.length > 1;

    for (const entry of entries) {
      const background = await buildBackgroundBundle(
        server.config,
        entry.file,
        options,
        statusUrl
      );
      const mainThreadCode = await buildMainThreadBundle(
        server.config,
        entry.file,
        options,
        true
      );
      const debugInfoFileName = getDebugInfoFilename(entry.name, isMultiEntry);
      const encoded = await encodeLynxBundle({
        backgroundCode: background.code,
        mainThreadCode,
        cssChunks: background.cssChunks,
        debugInfoFileName,
        isDev: true,
        options,
      });

      files.set(getBundleFilename(options, entry.name, isMultiEntry), {
        source: encoded.buffer,
        contentType: "application/octet-stream",
      });
      files.set(getWebBundleFilename(options, entry.name, isMultiEntry), {
        source: Buffer.from(encoded.webBundle),
        contentType: "application/json; charset=utf-8",
      });
      files.set(getTasmFilename(entry.name, isMultiEntry), {
        source: Buffer.from(JSON.stringify(encoded.encodeOptions, null, 2)),
        contentType: "application/json; charset=utf-8",
      });
      if (encoded.debugInfo) {
        files.set(debugInfoFileName, {
          source: Buffer.from(encoded.debugInfo),
          contentType: "application/json; charset=utf-8",
        });
      }
      for (const asset of background.assets) {
        files.set(asset.fileName, {
          source: outputAssetToBuffer(asset),
          contentType: contentTypeFor(asset.fileName),
        });
      }

      hash.update(encoded.buffer);
    }

    state.files = files;
    state.hash = hash.digest("hex");
    state.dirty = false;
    state.error = undefined;
  })().finally(() => {
    state.building = undefined;
  });

  return state.building;
}

async function buildBackgroundBundle(
  parentConfig: ResolvedConfig,
  entry: string,
  options: Required<
    Pick<
      PluginVueLynxViteOptions,
      "optionsApi" | "prodDevtools" | "autoPixelUnit"
    >
  > &
    PluginVueLynxViteOptions,
  devStatusUrl?: string
): Promise<{
  code: string;
  cssChunks: string[];
  assets: Rollup.OutputAsset[];
}> {
  const result = await build({
    configFile: false,
    root: parentConfig.root,
    mode: parentConfig.mode,
    logLevel: parentConfig.logLevel,
    base: parentConfig.base,
    resolve: {
      alias: vueLynxAliases(),
    },
    define: vueLynxDefines(options, Boolean(devStatusUrl)),
    plugins: [
      vue({
        template: {
          compilerOptions: {
            isNativeTag: () => true,
            whitespace: "condense",
            hoistStatic: false,
          },
        },
      }),
      backgroundOnlyPlugin(entry, options, devStatusUrl),
    ],
    build: {
      write: false,
      target: "es2019",
      cssCodeSplit: false,
      minify: !devStatusUrl,
      rollupOptions: {
        input: RESOLVED_BG_ENTRY_ID,
        output: {
          codeSplitting: false,
          entryFileNames: ".vite-lynx/background.js",
          chunkFileNames: ".vite-lynx/[name].js",
          assetFileNames: getAssetFileName,
        },
      },
    },
  });

  const outputs = getBuildOutputs(result);
  return {
    code: getSingleChunkCodeFromOutputs(outputs),
    cssChunks: getCssChunksFromOutputs(outputs),
    assets: outputs.filter(
      (item): item is Rollup.OutputAsset =>
        item.type === "asset" && !item.fileName.endsWith(".css")
    ),
  };
}

function backgroundOnlyPlugin(
  entry: string,
  options: PluginVueLynxViteOptions,
  devStatusUrl?: string
): Plugin {
  return {
    name: "lynx:vue-vite-background",
    enforce: "post",

    resolveId(id): string | undefined {
      if (id === BG_ENTRY_ID || id === RESOLVED_BG_ENTRY_ID) {
        return RESOLVED_BG_ENTRY_ID;
      }
      if (id === DEV_CLIENT_ID || id === RESOLVED_DEV_CLIENT_ID) {
        return RESOLVED_DEV_CLIENT_ID;
      }
      return undefined;
    },

    load(id): string | undefined {
      if (id === RESOLVED_DEV_CLIENT_ID) {
        return createDevClientCode(
          devStatusUrl,
          options.dev?.pollInterval ?? 500
        );
      }
      if (id !== RESOLVED_BG_ENTRY_ID) return undefined;
      return createBackgroundEntry(entry, Boolean(devStatusUrl));
    },

    transform: createBackgroundTransform(),
  };
}

function mainThreadPlugin(entry: string): Plugin {
  return {
    name: "lynx:vue-vite-main-thread",
    enforce: "post",

    resolveId(id): string | undefined {
      if (id === MT_ENTRY_ID || id === RESOLVED_MT_ENTRY_ID) {
        return RESOLVED_MT_ENTRY_ID;
      }
      return undefined;
    },

    load(id): string | undefined {
      if (id.endsWith(".css")) return "";
      if (id !== RESOLVED_MT_ENTRY_ID) return undefined;
      return [
        `import ${JSON.stringify(
          path.resolve(vueLynxRoot, "main-thread/dist/entry-main.js")
        )};`,
        `import ${JSON.stringify(
          reactWorkletRuntimePath
        )};`,
        `import ${JSON.stringify(normalizePath(entry))};`,
      ].join("\n");
    },

    transform: {
      filter: {
        id: /\.[cm]?[jt]sx?(?:\?.*)?$|\.vue(?:\?.*)?$|\.css(?:\?.*)?$/,
      },
      handler(code, id) {
        if (id.endsWith(".css")) return { code: "", map: null };
        if (
          !isFilesystemModule(id) ||
          isDependency(id) ||
          isVueLynxBootstrap(id)
        ) {
          return null;
        }

        const graphImports = extractViteGraphImports(code);

        if (!hasMainThreadDirective(code)) {
          return { code: graphImports, map: null };
        }

        const filename = cleanId(id);
        const result = transformReactLynxSync(code, {
          pluginName: "vue:vite-worklet-mt",
          filename,
          sourcemap: false,
          cssScope: false,
          shake: false,
          compat: false,
          refresh: false,
          defineDCE: false,
          directiveDCE: false,
          worklet: {
            target: "LEPUS",
            filename,
            runtimePkg: "vue-lynx",
          },
        });

        if (result.errors.length > 0) {
          for (const error of result.errors) {
            this.error(
              `[vue-lynx/vite] main-thread worklet transform: ${error.text}`
            );
          }
        }

        const registrations = extractRegistrations(result.code);
        return {
          code: [graphImports, registrations].filter(Boolean).join("\n"),
          map: null,
        };
      },
    },
  };
}

async function buildMainThreadBundle(
  parentConfig: ResolvedConfig,
  entry: string,
  options: Required<
    Pick<
      PluginVueLynxViteOptions,
      "optionsApi" | "prodDevtools" | "autoPixelUnit"
    >
  > &
    PluginVueLynxViteOptions,
  isDev: boolean
): Promise<string> {
  const result = await build({
    configFile: false,
    root: parentConfig.root,
    mode: parentConfig.mode,
    logLevel: parentConfig.logLevel,
    base: parentConfig.base,
    resolve: {
      alias: vueLynxAliases(),
    },
    define: vueLynxDefines(options, isDev),
    plugins: [
      vue({
        template: {
          compilerOptions: {
            isNativeTag: () => true,
            whitespace: "condense",
            hoistStatic: false,
          },
        },
      }),
      mainThreadPlugin(entry),
    ],
    build: {
      write: false,
      target: "es2019",
      cssCodeSplit: false,
      minify: !isDev,
      rollupOptions: {
        input: RESOLVED_MT_ENTRY_ID,
        output: {
          format: "es",
          codeSplitting: false,
          entryFileNames: "main-thread.js",
        },
      },
    },
  });

  const chunk = getBuildOutputs(result).find(
    (item): item is Rollup.OutputChunk => item.type === "chunk"
  );
  if (!chunk) {
    throw new Error("[vue-lynx/vite] main-thread build produced no JS chunk");
  }
  return chunk.code;
}

async function encodeLynxBundle({
  backgroundCode,
  mainThreadCode,
  cssChunks,
  debugInfoFileName,
  isDev,
  options,
}: {
  backgroundCode: string;
  mainThreadCode: string;
  cssChunks: string[];
  debugInfoFileName: string;
  isDev: boolean;
  options: PluginVueLynxViteOptions;
}): Promise<{
  buffer: Buffer;
  debugInfo: string;
  webBundle: string;
  encodeOptions: Record<string, unknown>;
}> {
  const targetSdkVersion = options.targetSdkVersion ?? "3.2";
  const wrappedBackground = wrapBackgroundRuntime(
    backgroundCode,
    BACKGROUND_MODULE_ID,
    targetSdkVersion
  );
  const css = cssChunksToMap(cssChunks, [vueScopeStripCSSPlugin], options.enableCSSSelector ?? true);

  const encodeOptions = {
    compilerOptions: {
      enableFiberArch: true,
      useLepusNG: true,
      enableReuseContext: true,
      bundleModuleMode: "ReturnByFunction",
      templateDebugUrl: getTemplateDebugUrl(options, debugInfoFileName),
      debugInfoOutside: options.debugInfoOutside ?? true,
      defaultDisplayLinear: true,
      enableCSSInvalidation:
        options.enableCSSInvalidation ?? options.enableCSSSelector ?? true,
      enableCSSSelector: options.enableCSSSelector ?? true,
      enableLepusDebug: isDev,
      enableRemoveCSSScope: false,
      targetSdkVersion,
      defaultOverflowVisible: true,
    },
    sourceContent: {
      dsl: "react_nodiff",
      appType: "card",
      config: {
        lepusStrict: true,
        useNewSwiper: true,
        enableNewIntersectionObserver: true,
        enableNativeList: true,
        enableA11y: true,
        enableAccessibilityElement: false,
        customCSSInheritanceList: options.customCSSInheritanceList,
        enableCSSInheritance: options.enableCSSInheritance ?? false,
        ...(options.enableCSSInlineVariables
          ? { enableCSSInlineVariables: true }
          : {}),
        enableNewGesture: false,
        removeDescendantSelectorScope: true,
      },
    },
    css: {
      ...css,
      chunks: undefined,
      contentMap: undefined,
    },
    lepusCode: {
      root: mainThreadCode,
      lepusChunk: {},
      filename: "main-thread.js",
    },
    manifest: {
      "/app-service.js": createAppService(BACKGROUND_MODULE_ID),
      [BACKGROUND_MODULE_ID]: wrappedBackground,
    },
    customSections: {},
  };

  const encode = getEncodeMode();
  const encoded = await Promise.resolve(encode(encodeOptions));

  return {
    buffer: encoded.buffer,
    debugInfo: encoded.lepus_debug ?? "",
    webBundle: createWebBundle(encodeOptions, backgroundCode, mainThreadCode),
    encodeOptions,
  };
}

function vueLynxAliases(): Record<string, string> {
  return {
    vue: "vue-lynx",
    "vue-lynx/internal/ops": path.resolve(vueLynxRoot, "internal/dist/ops.js"),
    "vue-lynx/main-thread": path.resolve(
      vueLynxRoot,
      "main-thread/dist/entry-main.js"
    ),
    "vue-lynx/entry-background": path.resolve(
      vueLynxRoot,
      "runtime/dist/entry-background.js"
    ),
  };
}

function createWebBundle(
  encodeOptions: Record<string, unknown>,
  backgroundCode: string,
  mainThreadCode: string
): string {
  const compilerOptions = asRecord(encodeOptions.compilerOptions);
  const sourceContent = asRecord(encodeOptions.sourceContent);
  const css = asRecord(encodeOptions.css);
  const lepusCode = asRecord(encodeOptions.lepusCode);

  const pageConfig = {
    ...compilerOptions,
    ...asRecord(sourceContent.config),
  };
  delete pageConfig.enableCSSInlineVariables;

  return JSON.stringify({
    styleInfo: genStyleInfo(asStyleMap(css.cssMap)),
    manifest: {
      "/app-service.js": backgroundCode,
    },
    cardType: String(sourceContent.dsl ?? "").substring(0, 5),
    appType: sourceContent.appType ?? "card",
    pageConfig,
    lepusCode: {
      ...asRecord(lepusCode.lepusChunk),
      root: mainThreadCode,
    },
    customSections: asRecord(encodeOptions.customSections),
    elementTemplates: asRecord(encodeOptions.elementTemplates),
  });
}

type LynxStyleNode = Record<string, unknown>;

interface CssTreeListItem {
  data: CssTreeNode;
  next: CssTreeListItem | null;
}

interface CssTreeList {
  head: CssTreeListItem | null;
  remove(item: CssTreeListItem): void;
}

interface CssTreeNode {
  type?: string;
  name?: { name?: string };
  children?: CssTreeList;
  prelude?: CssTreeNode;
  block?: CssTreeNode;
}

const vueScopeStripCSSPlugin = {
  name: "vue-scope-strip",
  phaseStandard(ast: CssTreeNode): void {
    stripVueScopeFromAST(ast);
  },
};

function stripVueScopeFromAST(node: CssTreeNode): void {
  if (node.children) {
    let item = node.children.head;
    while (item) {
      const next = item.next;
      if (
        item.data.type === "AttributeSelector" &&
        item.data.name?.name?.startsWith("data-v-")
      ) {
        node.children.remove(item);
      } else {
        stripVueScopeFromAST(item.data);
      }
      item = next;
    }
  }

  if (node.prelude) stripVueScopeFromAST(node.prelude);
  if (node.block) stripVueScopeFromAST(node.block);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStyleMap(value: unknown): Record<string, LynxStyleNode[]> {
  return asRecord(value) as Record<string, LynxStyleNode[]>;
}

function asArray(value: unknown): LynxStyleNode[] {
  return Array.isArray(value) ? (value as LynxStyleNode[]) : [];
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

function nestedStringValue(value: unknown, key: string): string {
  return stringValue(asRecord(value)[key]);
}

type CssTreeSelector = {
  type?: string;
  name?: string;
  children?: {
    toArray(): CssTreeSelector[];
  };
};

type CssTreeAst = {
  children: {
    first: {
      prelude: {
        children: {
          toArray(): CssTreeSelector[];
        };
      };
    };
  };
};

function generateCss(node: CssTreeSelector): string {
  return csstree.generate(node as Parameters<typeof csstree.generate>[0]);
}

function genStyleInfo(cssMap: Record<string, LynxStyleNode[]>): Record<
  string,
  unknown
> {
  return Object.fromEntries(
    Object.entries(cssMap).map(([cssId, nodes]) => {
      const contentsAtom: string[] = [];
      const imports: string[] = [];
      const rules: Record<string, unknown>[] = [];

      for (const node of nodes) {
        if (node.type === "FontFaceRule") {
          contentsAtom.push(
            [
              "@font-face {",
              asArray(node.style)
                .map(
                  (declaration: LynxStyleNode) =>
                    `${stringValue(declaration.name)}:${stringValue(
                      declaration.value
                    )}`
                )
                .join(";"),
              "}",
            ].join("")
          );
        } else if (node.type === "ImportRule") {
          imports.push(stringValue(node.href));
        } else if (node.type === "KeyframesRule") {
          contentsAtom.push(
            [
              `@keyframes ${nestedStringValue(node.name, "value")} {`,
              asArray(node.styles)
                .map(
                  (keyframesStyle: LynxStyleNode) =>
                    `${nestedStringValue(
                      keyframesStyle.keyText,
                      "value"
                    )} {${asArray(keyframesStyle.style)
                      .map(
                        (declaration: LynxStyleNode) =>
                          `${stringValue(declaration.name)}:${stringValue(
                            declaration.value
                          )};`
                      )
                      .join("")}}`
                )
                .join(" "),
              "}",
            ].join("")
          );
        } else if (node.type === "StyleRule") {
          const ast = csstree.parse(
            `${nestedStringValue(
              node.selectorText,
              "value"
            )}{ --mocked-declaration:1;}`
          ) as unknown as CssTreeAst;
          const selectors = ast.children.first.prelude.children.toArray();
          const groupedSelectors: unknown[] = [];

          for (const selectorList of selectors) {
            let plainSelectors: string[] = [];
            let pseudoClassSelectors: string[] = [];
            let pseudoElementSelectors: string[] = [];
            const currentSplitSelectorInfo: unknown[] = [];

            for (const selector of selectorList.children?.toArray() ?? []) {
              if (
                selector.type === "PseudoClassSelector" &&
                selector.name === "root"
              ) {
                plainSelectors.push('[lynx-tag="page"]');
              } else if (selector.type === "PseudoClassSelector") {
                pseudoClassSelectors.push(generateCss(selector));
              } else if (selector.type === "PseudoElementSelector") {
                if (selector.name === "placeholder") {
                  pseudoClassSelectors.push("::part(input)::placeholder");
                } else {
                  pseudoElementSelectors.push(generateCss(selector));
                }
              } else if (selector.type === "TypeSelector") {
                plainSelectors.push(`[lynx-tag="${stringValue(selector.name)}"]`);
              } else if (selector.type === "Combinator") {
                currentSplitSelectorInfo.push(
                  plainSelectors,
                  pseudoClassSelectors,
                  pseudoElementSelectors,
                  [generateCss(selector)]
                );
                plainSelectors = [];
                pseudoClassSelectors = [];
                pseudoElementSelectors = [];
              } else {
                plainSelectors.push(generateCss(selector));
              }
            }

            currentSplitSelectorInfo.push(
              plainSelectors,
              pseudoClassSelectors,
              pseudoElementSelectors,
              []
            );
            groupedSelectors.push(currentSplitSelectorInfo);
          }

          const decl = asArray(node.style).map((declaration: LynxStyleNode) => [
            stringValue(declaration.name),
            stringValue(declaration.value).replaceAll(
              /\{\{--([^}]+)\}\}/g,
              "var(--$1)"
            ),
          ]);
          for (const [name, value] of Object.entries(
            asRecord(node.variables)
          )) {
            decl.push([name, stringValue(value)]);
          }
          rules.push({
            sel: groupedSelectors,
            decl,
          });
        }
      }

      const info: Record<string, unknown> = {
        content: [contentsAtom.join("\n")],
        rules,
      };
      if (imports.length > 0) {
        info.imports = imports;
      }
      return [cssId, info];
    })
  );
}

function vueLynxDefines(
  options: Required<
    Pick<
      PluginVueLynxViteOptions,
      "optionsApi" | "prodDevtools" | "autoPixelUnit"
    >
  >,
  isDev: boolean
): Record<string, string> {
  return {
    __DEV__: isDev ? "true" : "false",
    __VUE_OPTIONS_API__: options.optionsApi ? "true" : "false",
    __VUE_PROD_DEVTOOLS__: options.prodDevtools ? "true" : "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    __VUE_LYNX_AUTO_PIXEL_UNIT__: JSON.stringify(options.autoPixelUnit),
  };
}

function createBackgroundEntry(
  entry: string,
  includeDevClient: boolean
): string {
  return [
    `import ${JSON.stringify(
      path.resolve(vueLynxRoot, "runtime/dist/entry-background.js")
    )};`,
    includeDevClient ? `import ${JSON.stringify(DEV_CLIENT_ID)};` : "",
    `import ${JSON.stringify(normalizePath(entry))};`,
  ]
    .filter(Boolean)
    .join("\n");
}

function createBackgroundTransform(): Plugin["transform"] {
  return {
    filter: {
      id: /\.[cm]?[jt]sx?(?:\?.*)?$|\.vue(?:\?.*)?$/,
    },
    handler(code, id) {
      if (
        !isFilesystemModule(id) ||
        isDependency(id) ||
        !hasMainThreadDirective(code)
      ) {
        return null;
      }

      const result = transformReactLynxSync(code, {
        pluginName: "vue:vite-worklet",
        filename: cleanId(id),
        sourcemap: false,
        cssScope: false,
        shake: false,
        compat: false,
        refresh: false,
        defineDCE: false,
        directiveDCE: false,
        worklet: {
          target: "JS",
          filename: cleanId(id),
          runtimePkg: "vue-lynx",
        },
      });

      if (result.errors.length > 0) {
        for (const error of result.errors) {
          this.error(
            `[vue-lynx/vite] background worklet transform: ${error.text}`
          );
        }
      }

      return { code: result.code, map: null };
    },
  };
}

type BuildOutput = {
  output: Array<Rollup.OutputChunk | Rollup.OutputAsset>;
};

function getBuildOutputs(
  result: Awaited<ReturnType<typeof build>>
): Array<Rollup.OutputChunk | Rollup.OutputAsset> {
  const buildOutput = result as unknown as BuildOutput | BuildOutput[];
  return Array.isArray(buildOutput)
    ? buildOutput.flatMap((item) => item.output)
    : buildOutput.output;
}

function getSingleChunkCodeFromOutputs(
  outputs: Array<Rollup.OutputChunk | Rollup.OutputAsset>
): string {
  const chunks = outputs.filter(
    (item): item is Rollup.OutputChunk => item.type === "chunk"
  );
  if (chunks.length !== 1) {
    throw new Error(
      `[vue-lynx/vite] expected one background chunk, got ${chunks.length}`
    );
  }
  return chunks[0]!.code;
}

function getCssChunksFromOutputs(
  outputs: Array<Rollup.OutputChunk | Rollup.OutputAsset>
): string[] {
  return outputs
    .filter(
      (item): item is Rollup.OutputAsset =>
        item.type === "asset" && item.fileName.endsWith(".css")
    )
    .map((asset) => outputAssetToBuffer(asset).toString("utf-8"));
}

function outputAssetToBuffer(asset: Rollup.OutputAsset): Buffer {
  if (typeof asset.source === "string") {
    return Buffer.from(asset.source);
  }
  return Buffer.from(asset.source);
}

function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".json")) return "application/json; charset=utf-8";
  if (fileName.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (fileName.endsWith(".css")) return "text/css; charset=utf-8";
  if (fileName.endsWith(".png")) return "image/png";
  if (fileName.endsWith(".jpg") || fileName.endsWith(".jpeg"))
    return "image/jpeg";
  if (fileName.endsWith(".svg")) return "image/svg+xml";
  if (fileName.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

function cleanId(id: string): string {
  return id.replace(/\?.*$/, "");
}

function isFilesystemModule(id: string): boolean {
  return path.isAbsolute(cleanId(id));
}

function isDependency(id: string): boolean {
  return id.includes("/node_modules/");
}

function isVueLynxBootstrap(id: string): boolean {
  const clean = cleanId(id);
  return (
    clean.startsWith(path.resolve(vueLynxRoot, "main-thread")) ||
    clean.startsWith(path.resolve(vueLynxRoot, "internal"))
  );
}

function hasMainThreadDirective(code: string): boolean {
  return code.includes("'main thread'") || code.includes('"main thread"');
}

function extractViteGraphImports(source: string): string {
  const imports = new Set<string>();
  const importRe =
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(source)) !== null) {
    const specifier = match[1]!;
    if (specifier.includes("?vue") && !specifier.includes("type=script")) {
      continue;
    }
    if (
      specifier.startsWith(".") ||
      specifier.startsWith("/") ||
      specifier.includes("?vue&type=script")
    ) {
      imports.add(specifier);
    }
  }

  const localImports = extractLocalImports(source);
  if (localImports) {
    for (const line of localImports.split("\n")) {
      const specifier = /import\s+['"]([^'"]+)['"]/.exec(line)?.[1];
      if (specifier) imports.add(specifier);
    }
  }

  return [...imports]
    .map((specifier) => `import ${JSON.stringify(specifier)};`)
    .join("\n");
}

function createDevClientCode(
  statusUrl: string | undefined,
  interval: number
): string {
  if (!statusUrl) return "";
  return `
const __vueLynxStatusUrl = ${JSON.stringify(statusUrl)};
const __vueLynxPollInterval = ${JSON.stringify(interval)};
let __vueLynxCurrentHash = '';

function __vueLynxReload() {
  const modules = typeof NativeModules !== 'undefined' ? NativeModules : {};
  const modern = modules.LynxDevToolSetModule;
  const legacy = modules.LynxDevtoolSetModule;
  const invokeCdp = modern && typeof modern.invokeCdp === 'function'
    ? modern.invokeCdp.bind(modern)
    : legacy && typeof legacy.invokeCdp === 'function'
      ? legacy.invokeCdp.bind(legacy, 'Page.reload')
      : null;
  if (!invokeCdp) {
    console.warn('[vue-lynx/vite] bundle updated; reload manually because DevTool reload API is unavailable.');
    return;
  }
  invokeCdp(JSON.stringify({
    method: 'Page.reload',
    params: { ignoreCache: true },
  }), function() {});
}

async function __vueLynxPoll() {
  try {
    const res = await fetch(__vueLynxStatusUrl + '?t=' + Date.now());
    const status = await res.json();
    if (status.error) {
      console.error('[vue-lynx/vite] rebuild failed:', status.error);
      return;
    }
    if (!status.hash) return;
    if (!__vueLynxCurrentHash) {
      __vueLynxCurrentHash = status.hash;
      return;
    }
    if (__vueLynxCurrentHash !== status.hash) {
      __vueLynxCurrentHash = status.hash;
      __vueLynxReload();
    }
  } catch (error) {
    console.warn('[vue-lynx/vite] failed to poll dev server:', error);
  }
}

setInterval(__vueLynxPoll, __vueLynxPollInterval);
void __vueLynxPoll();
`;
}

function createWebPreviewHtml(
  webBundleUrl: string,
  webPreviewUrl: string
): string {
  return `<!DOCTYPE html>
<html>
<head>
  <title>Vite Lynx App</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${webPreviewUrl}/static/css/client.css">
  <style>
    html,
    body,
    #root {
      width: 100%;
      height: 100%;
      margin: 0;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="${webPreviewUrl}/static/js/client.js"></script>
  <script type="module">
    await customElements.whenDefined('lynx-view');
    const root = document.getElementById('root');
    const view = document.createElement('lynx-view');
    view.setAttribute('url', ${JSON.stringify(webBundleUrl)});
    view.setAttribute('style', 'width:100vw;height:100vh;display:block;');
    root.append(view);
  </script>
</body>
</html>`;
}

async function serveWebPreviewStatic(
  pathname: string,
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(data?: string | Buffer): void;
  }
): Promise<void> {
  let relativePath: string;
  try {
    relativePath = decodeURIComponent(
      pathname.slice(`${WEB_PREVIEW_PATH}/`.length)
    );
  } catch {
    sendText(res, 400, "Invalid web preview asset path");
    return;
  }

  if (
    path.isAbsolute(relativePath) ||
    relativePath.split(/[\\/]/).includes("..")
  ) {
    sendText(res, 403, "Invalid web preview asset path");
    return;
  }

  const filePath = path.resolve(webCoreClientProdRoot, relativePath);
  if (
    filePath !== webCoreClientProdRoot &&
    !filePath.startsWith(`${webCoreClientProdRoot}${path.sep}`)
  ) {
    sendText(res, 403, "Invalid web preview asset path");
    return;
  }

  try {
    sendBuffer(res, await fs.readFile(filePath), contentTypeFor(filePath));
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    if (code === "ENOENT" || code === "EISDIR") {
      sendText(res, 404, "Web preview asset not found");
      return;
    }
    throw error;
  }
}

function shouldInvalidateForFile(file: string, root: string): boolean {
  const clean = path.resolve(file);
  return (
    clean.startsWith(path.resolve(root, "src")) ||
    clean.includes(`${path.sep}packages${path.sep}vue-lynx${path.sep}`) ||
    clean.endsWith("vite.config.ts") ||
    clean.endsWith("vite.config.js")
  );
}

function getBundleFilenames(
  options: PluginVueLynxViteOptions,
  entries: ResolvedEntry[]
): string[] {
  const isMultiEntry = entries.length > 1;
  return entries.flatMap((entry) =>
    [
      getBundleFilename(options, entry.name, isMultiEntry),
      getWebBundleFilename(options, entry.name, isMultiEntry),
    ]
  );
}

function getBundleFilename(
  options: PluginVueLynxViteOptions,
  name: string,
  isMultiEntry: boolean
): string {
  const pattern =
    options.filename ??
    (isMultiEntry ? "[name].lynx.bundle" : "main.lynx.bundle");
  return pattern.includes("[name]")
    ? pattern.replace(/\[name\]/g, name)
    : pattern;
}

function getWebBundleFilename(
  options: PluginVueLynxViteOptions,
  name: string,
  isMultiEntry: boolean
): string {
  const lynxFilename = getBundleFilename(options, name, isMultiEntry);
  const pattern =
    options.webFilename ??
    lynxFilename
      .replace(/\.lynx(\.bundle)$/u, ".web$1")
      .replace(/\.lynx\.bundle$/u, ".web.bundle");
  if (pattern !== lynxFilename) return pattern;
  return isMultiEntry ? `${name}.web.bundle` : "main.web.bundle";
}

type AssetFileNameInfo = {
  name?: string;
  names?: string[];
  originalFileNames?: string[];
};

function getAssetFileName(assetInfo: AssetFileNameInfo): string {
  const name =
    assetInfo.names?.[0] ??
    assetInfo.name ??
    assetInfo.originalFileNames?.[0] ??
    "";

  if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/iu.test(name)) {
    return "static/image/[name].[hash][extname]";
  }

  return ".vite-lynx/[name][extname]";
}

function getTasmFilename(name: string, isMultiEntry: boolean): string {
  return isMultiEntry ? `.vite-lynx/${name}/tasm.json` : ".vite-lynx/tasm.json";
}

function getDebugInfoFilename(name: string, isMultiEntry: boolean): string {
  return isMultiEntry
    ? `.vite-lynx/${name}/debug-info.json`
    : ".vite-lynx/debug-info.json";
}

function getTemplateDebugUrl(
  options: PluginVueLynxViteOptions,
  debugInfoFileName: string
): string {
  if (options.debugInfoOutside === false) return "";
  if (options.templateDebugUrl) return options.templateDebugUrl;
  if (!options.assetPrefix) return "";
  return joinUrlPath(options.assetPrefix, debugInfoFileName);
}

function stripBasePath(pathname: string, base: string): string {
  const basePath = configBasePath(base);
  if (basePath !== "/" && pathname.startsWith(basePath)) {
    return `/${pathname.slice(basePath.length)}`;
  }
  return pathname;
}

function configBasePath(base: string): string {
  if (!base || base === "./") return "/";
  if (/^https?:\/\//.test(base)) {
    return new URL(base).pathname || "/";
  }
  return base.startsWith("/") ? base : `/${base}`;
}

function joinUrlPath(base: string, file: string): string {
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${file.replace(/^\//, "")}`;
}

function getRequestBaseUrl(
  req: { headers: { host?: string | undefined } },
  server: ViteDevServer
): string {
  const protocol = server.config.server.https ? "https" : "http";
  const host =
    req.headers.host ??
    server.resolvedUrls?.local[0]
      ?.replace(/^https?:\/\//, "")
      .replace(/\/$/, "") ??
    `localhost:${server.config.server.port ?? 5173}`;
  return `${protocol}://${host}/`;
}

function sendJson(
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(data?: string | Buffer): void;
  },
  value: unknown
): void {
  res.statusCode = 200;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(value));
}

function sendText(
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(data?: string | Buffer): void;
  },
  statusCode: number,
  value: string
): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end(value);
}

function sendHtml(
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(data?: string | Buffer): void;
  },
  value: string
): void {
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("content-length", String(Buffer.byteLength(value)));
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  res.end(value);
}

function sendBuffer(
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(data?: string | Buffer): void;
  },
  value: Buffer,
  contentType: string
): void {
  res.statusCode = 200;
  res.setHeader("content-type", contentType);
  res.setHeader("content-length", String(value.byteLength));
  res.end(value);
}

function printDevUrls(
  server: ViteDevServer,
  filenames: string[],
  options: PluginVueLynxViteOptions
): void {
  const localUrls = server.resolvedUrls?.local ?? [];
  const baseUrls =
    localUrls.length > 0
      ? localUrls
      : [`http://localhost:${server.config.server.port ?? 5173}/`];
  const schema = options.dev?.schema ?? ((url: string) => ({ http: url }));

  for (const baseUrl of baseUrls) {
    console.info(color.green("[vue-lynx/vite] Lynx bundle URLs"));
    for (const filename of filenames) {
      const bundleUrl = new URL(
        joinUrlPath(configBasePath(server.config.base), filename),
        baseUrl
      ).toString();
      const schemas = schema(bundleUrl);
      const urls = typeof schemas === "string" ? { default: schemas } : schemas;
      for (const [name, url] of Object.entries(urls)) {
        console.info(`  ${filename} ${name}: ${url}`);
        if (options.dev?.qrcode !== false && process.stdout.isTTY) {
          console.info(renderUnicodeCompact(url));
        }
      }
    }
  }
}
