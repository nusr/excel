import dts from 'vite-plugin-dts';
import { createLibConfig, dependencyExternal, peerExternal } from './vite.lib.mts';

// ESM build for bundlers: dependencies stay external so consumers can dedupe and tree-shake them.
export default createLibConfig({
  formats: ['es'],
  external: [...peerExternal, ...dependencyExternal],
  emptyOutDir: true,
  plugins: [
    dts({ exclude: ['node_modules/**', '**/__tests__/**', '**/*.test.ts', '**/*.test.tsx'] }),
  ],
});
