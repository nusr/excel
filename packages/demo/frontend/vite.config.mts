import { defineConfig } from 'vite';
import type { AliasOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { join } from 'node:path';
import packageJson from './package.json' with { type: 'json' };

function htmlSlot(options: Record<string, string>) {
  return {
    name: 'html-slot',
    transformIndexHtml(indexHtml: string) {
      for (const [key, value] of Object.entries(options)) {
        indexHtml = indexHtml.replace(key, value);
      }

      return indexHtml;
    },
  };
}

export default defineConfig((env) => {
  const isLocalMode = env.mode === 'development' || env.mode === 'e2e';
  const dirPath = join(import.meta.dirname, '..', '..', 'excel-collab', 'src');
  const alias: AliasOptions = isLocalMode
    ? {
        'excel-collab': dirPath,
      }
    : {};

  return {
    base: process.env.ROOT_BASE_URL || undefined,
    plugins: [
      react(),
      codecovVitePlugin({
        enableBundleAnalysis: process.env.CODECOV_TOKEN !== undefined,
        bundleName: 'demo',
        uploadToken: process.env.CODECOV_TOKEN,
      }),
      htmlSlot({
        '<!--BUNDLE_INFO-->': `<script>window.__bundle_info = ${JSON.stringify({ time: new Date().toISOString(), commit_id: process.env.COMMIT_ID ?? `v${packageJson.version}` })}</script>`,
      }),
    ],
    build: {
      modulePreload: true,
      sourcemap: true,
      outDir: 'dist',
      manifest: true,
      // The lazy-loaded editor chunk is ~457 kB gzipped; Vite measures its uncompressed size.
      chunkSizeWarningLimit: 1800,
    },
    resolve: {
      alias,
      dedupe: ['yjs'],
    },
    // The dependency scanner does not follow `?worker` imports, so worker-only deps would be
    // optimized on first use and trigger a full page reload.
    optimizeDeps: isLocalMode ? { entries: ['index.html', join(dirPath, 'worker.ts')] } : undefined,
    server: {
      port: 3000,
      open: false,
      host: true,
    },
  };
});
