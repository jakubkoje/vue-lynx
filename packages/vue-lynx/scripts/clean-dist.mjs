import { rm } from 'node:fs/promises';

const distDirs = [
  'internal/dist',
  'internal/tsconfig.build.tsbuildinfo',
  'runtime/dist',
  'runtime/tsconfig.build.tsbuildinfo',
  'main-thread/dist',
  'main-thread/tsconfig.build.tsbuildinfo',
  'plugin/dist',
  'plugin/tsconfig.build.tsbuildinfo',
  'types/dist',
  'types/tsconfig.build.tsbuildinfo',
];

await Promise.all(
  distDirs.map(dir => rm(new URL(`../${dir}`, import.meta.url), {
    force: true,
    recursive: true,
  })),
);
