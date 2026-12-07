import { defineConfig } from 'vite';
import { dependencyExternal } from './vite.lib.mts';

// Entry for consumers who host the editor's worker themselves (see src/workerMethod.ts).
export default defineConfig({
  build: {
    outDir: 'lib',
    emptyOutDir: false,
    lib: {
      entry: './src/workerMethod.ts',
      formats: ['es', 'cjs'],
      fileName: (format) => (format === 'es' ? 'workerMethod.mjs' : 'workerMethod.cjs'),
    },
    rollupOptions: { external: dependencyExternal },
  },
});
