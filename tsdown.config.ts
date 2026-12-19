import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/identity.ts', 'src/extensions.ts', 'src/model.ts'],
  format: ['esm', 'cjs'],
  // Keep the published file names (dist/index.js + index.cjs, index.d.ts + index.d.cts)
  // that package.json `exports` points at, rather than tsdown's .mjs/.d.mts default.
  fixedExtension: false,
  dts: true,
  clean: true,
  sourcemap: true,
});
