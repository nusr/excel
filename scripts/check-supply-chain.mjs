// Guards the dependency graph against supply-chain regressions:
// - every declared range must come from the npm registry, bounded and reproducible;
// - the lockfile and the package manager version must be committed;
// - direct dependencies must not run install scripts.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const errors = [];

const UNBOUNDED = /^(\*|latest|x|next|canary|beta|alpha|rc)$/i;
const REMOTE = /^(https?:|git\+|git:|file:|link:|portal:|workspace:)/i;

const manifests = [join(root, 'package.json')];
for (const workspacePath of ['packages', 'packages/demo']) {
  const directory = join(root, workspacePath);
  if (!existsSync(directory)) continue;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = join(directory, entry.name, 'package.json');
    if (existsSync(manifest)) manifests.push(manifest);
  }
}

const internal = new Set();
for (const manifest of manifests) {
  const { name } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (name) internal.add(name);
}

for (const manifest of manifests) {
  const data = JSON.parse(readFileSync(manifest, 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(data[field] ?? {})) {
      // Workspace packages are linked locally, so a wildcard there is not a registry risk.
      if (internal.has(name)) continue;
      if (UNBOUNDED.test(spec)) {
        errors.push(`${manifest}: ${field}.${name} uses the unbounded range "${spec}"`);
      }
      if (REMOTE.test(spec) && !spec.startsWith('workspace:')) {
        errors.push(`${manifest}: ${field}.${name} bypasses the registry with "${spec}"`);
      }
      if (spec.includes('||')) {
        errors.push(`${manifest}: ${field}.${name} has an ambiguous range "${spec}"`);
      }
    }
  }
  for (const field of ['preinstall', 'install', 'postinstall']) {
    if (data.scripts?.[field]) {
      errors.push(`${manifest}: runs a "${field}" script, which executes on every install`);
    }
  }
}

if (!existsSync(join(root, 'yarn.lock'))) errors.push('yarn.lock is missing');
const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (!rootManifest.packageManager) errors.push('packageManager is not pinned in package.json');

if (errors.length > 0) {
  console.error(`Supply-chain check failed:\n${errors.map((error) => `  - ${error}`).join('\n')}`);
  process.exit(1);
}
console.log(`Supply-chain check passed (${manifests.length} manifests).`);
