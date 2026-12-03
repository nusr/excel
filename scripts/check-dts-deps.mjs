// Verifies that every bare module referenced by the published type declarations (reachable from
// the package's `types` entries) is declared in `dependencies` or `peerDependencies`; otherwise
// consumers cannot resolve those types.
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const packageDir = resolve(process.argv[2] ?? 'packages/excel-collab');
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
const declared = new Set([
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.peerDependencies ?? {}),
]);

const entries = new Set();
if (pkg.types) entries.add(pkg.types);
for (const value of Object.values(pkg.exports ?? {})) {
  if (value && typeof value === 'object' && value.types) entries.add(value.types);
}

const specifierPattern =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|\/\/\/\s*<reference\s+types=['"]([^'"]+)['"]/g;

function resolveRelative(from, specifier) {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    base,
    `${base}.d.ts`,
    base.replace(/\.(m|c)?js$/, '.d.ts'),
    join(base, 'index.d.ts'),
  ]) {
    if (candidate.endsWith('.d.ts') && existsSync(candidate)) return candidate;
  }
  return undefined;
}

function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const missing = new Map();
const visited = new Set();
const queue = [...entries].map((entry) => resolve(packageDir, entry));
while (queue.length > 0) {
  const file = queue.pop();
  if (visited.has(file)) continue;
  visited.add(file);
  if (!existsSync(file)) {
    console.error(`Missing declaration file: ${file}`);
    process.exitCode = 1;
    continue;
  }
  for (const match of readFileSync(file, 'utf8').matchAll(specifierPattern)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier.startsWith('.')) {
      const target = resolveRelative(file, specifier);
      if (target) queue.push(target);
      continue;
    }
    const name = packageName(specifier);
    if (
      name === pkg.name ||
      declared.has(name) ||
      builtinModules.includes(name.replace(/^node:/, ''))
    )
      continue;
    if (!missing.has(name)) missing.set(name, new Set());
    missing.get(name).add(file.slice(packageDir.length + 1));
  }
}

if (missing.size > 0) {
  console.error(`${pkg.name}: published types reference undeclared packages:`);
  for (const [name, files] of missing) console.error(`  ${name} (${[...files].join(', ')})`);
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log(`${pkg.name}: ${visited.size} declaration files reference only declared packages.`);
}
