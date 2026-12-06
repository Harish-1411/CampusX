import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared package ships TypeScript source, so it is bundled into the server build.
  noExternal: ['@campusx/shared'],
  external: ['mongodb-memory-server'],
});
