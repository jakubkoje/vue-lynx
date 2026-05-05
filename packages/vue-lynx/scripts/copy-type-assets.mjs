import { mkdir, copyFile } from 'node:fs/promises';

const copies = [
  [
    '../types/src/volar-plugin.cjs',
    '../types/dist/volar-plugin.cjs',
  ],
];

await Promise.all(copies.map(async ([srcPath, destPath]) => {
  const src = new URL(srcPath, import.meta.url);
  const dest = new URL(destPath, import.meta.url);
  await mkdir(new URL('.', dest), { recursive: true });
  await copyFile(src, dest);
}));
