# Vue Lynx — Agent Guidelines

## Tooling

- Use `mise exec -- pnpm ...` for all local commands.
- Do not install tools globally.
- The package, examples, templates, and website are Vite-based.
- The `vue-lynx` Vite plugin builds two native bundle layers:
  - Background Thread: Vue runtime plus user app code.
  - Main Thread: PAPI bootstrap plus worklet registrations.

## Debugging Checklist

When investigating runtime errors in Lynx bundles:

1. Clear app caches and restart the dev server.
2. Rebuild `vue-lynx` before testing examples that consume the workspace package.
3. For worklet errors, compare Background Thread `_wkltId` hashes with Main Thread `registerWorkletInternal` hashes in the generated bundle debug output.
4. Restart LynxExplorer when a stale native error toast survives navigation.

## Key Files

| File | Purpose |
| --- | --- |
| `packages/vue-lynx/plugin/src/vite.ts` | Vite plugin, bundle encoding, dev server middleware |
| `packages/vue-lynx/plugin/src/vite-runtime-wrapper.ts` | Native runtime wrapper helpers |
| `packages/vue-lynx/plugin/src/loaders/worklet-utils.ts` | Worklet import/registration extraction helpers |
| `packages/vue-lynx/main-thread/src/entry-main.ts` | Main Thread bootstrap |
| `packages/vue-lynx/main-thread/src/ops-apply.ts` | Main Thread ops interpreter |
| `packages/vue-lynx/runtime/src/index.ts` | Background Thread custom renderer |

## Tests

The `packages/upstream-tests/` directory re-runs selected Vue core test suites against the custom renderer.

| Command | Config | Adapter | What it exercises |
| --- | --- | --- | --- |
| `pnpm test` | `vitest.config.ts` | `lynx-runtime-test.ts` | runtime-core logic only |
| `pnpm test:dom` | `vitest.dom.config.ts` | `lynx-runtime-dom-bridge.ts` | Background ops to Main Thread bridge through jsdom |
