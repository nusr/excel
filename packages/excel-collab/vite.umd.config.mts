import { createLibConfig, peerExternal } from './vite.lib.mts';

// Self-contained UMD build for CommonJS and <script> consumers: only peers stay external.
export default createLibConfig({
  formats: ['umd'],
  external: peerExternal,
  emptyOutDir: false,
});
