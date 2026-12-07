// Guards the published bundles against regressions that only show up for consumers:
// - the UMD build must run from a <script> tag, where `process` does not exist;
// - the ESM entry must not ship the formula engine on the main thread (it lives in the worker).
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const lib = join(resolve(process.argv[2] ?? 'packages/excel-collab'), 'lib');
const errors = [];

const umd = readFileSync(join(lib, 'index.umd.js'), 'utf8');
if (/\bprocess\.env\b/.test(umd)) {
  errors.push('index.umd.js references process.env, which breaks <script> usage');
}

// The inlined worker is one long string literal; everything else runs on the main thread.
const isWorkerSource = (line) => line.length > 50_000 && line.includes('sourceMappingURL=worker');
const mainThread = readdirSync(lib)
  .filter(
    (name) =>
      (name === 'index.es.js' || name.endsWith('.mjs')) && !/^(protocol|workerMethod)\./.test(name),
  )
  .map((name) => [
    name,
    readFileSync(join(lib, name), 'utf8')
      .split('\n')
      .filter((line) => !isWorkerSource(line))
      .join('\n'),
  ]);
for (const [name, code] of mainThread) {
  if (/\bprocess\.env\b/.test(code)) errors.push(`${name} references process.env`);
  // Statistics helper that only the formula library pulls in.
  if (code.includes('gammaln')) errors.push(`${name} bundles the formula engine`);
}

if (errors.length > 0) {
  console.error(`Bundle check failed:\n${errors.map((error) => `  - ${error}`).join('\n')}`);
  process.exit(1);
}
console.log(`Bundle check passed (${mainThread.length} main-thread files, UMD).`);
