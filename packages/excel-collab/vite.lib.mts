import { defineConfig, esmExternalRequirePlugin, type PluginOption } from 'vite';
import { codecovVitePlugin } from '@codecov/vite-plugin';
import packageJson from './package.json' with { type: 'json' };

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const packagePattern = (name: string) => new RegExp(`^${escape(name)}(?:/|$)`);

export const peerExternal = Object.keys(packageJson.peerDependencies).map(packagePattern);
export const dependencyExternal = Object.keys(packageJson.dependencies).map(packagePattern);

export function createLibConfig(options: {
  formats: ['es'] | ['umd'];
  external: RegExp[];
  emptyOutDir: boolean;
  plugins?: PluginOption[];
  define?: Record<string, string>;
}) {
  return defineConfig({
    base: './',
    define: options.define,
    plugins: [
      // Let the plugin externalize packages so bundled CommonJS uses ESM imports.
      esmExternalRequirePlugin({ external: options.external }),
      ...(options.plugins ?? []),
      codecovVitePlugin({
        enableBundleAnalysis: process.env.CODECOV_TOKEN !== undefined,
        bundleName: `excel-collab-${options.formats[0]}`,
        uploadToken: process.env.CODECOV_TOKEN,
      }),
    ],
    build: {
      sourcemap: true,
      outDir: 'lib',
      emptyOutDir: options.emptyOutDir,
      minify: true,
      lib: {
        entry: './src/index.ts',
        cssFileName: 'style',
        name: 'Excel',
        formats: options.formats,
        fileName: (format, entryName) => `${entryName}.${format}.js`,
      },
      rollupOptions: {
        output: {
          globals: {
            react: 'React',
            'react-dom': 'ReactDOM',
            'react/jsx-runtime': 'ReactJsxRuntime',
            'react/jsx-dev-runtime': 'ReactJsxDevRuntime',
            'react-dom/client': 'ReactDOMClient',
            yjs: 'Y',
          },
        },
      },
    },
    resolve: {
      dedupe: ['yjs'],
    },
  });
}
