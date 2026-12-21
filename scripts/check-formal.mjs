// Runs the TLA+ model in formal/ with TLC when a Java runtime is available.
// The toolchain is optional: contributors without Java still pass this check.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const jar = process.env.TLA2TOOLS_JAR ?? join(process.cwd(), 'formal', 'tla2tools.jar');
// With no arguments every formal/*.tla spec runs against its sibling .cfg.
const specs = process.argv[2]
  ? [resolve(process.argv[2])]
  : readdirSync(resolve('formal'))
      .filter((name) => name.endsWith('.tla'))
      .sort()
      .map((name) => resolve('formal', name));

function findJava() {
  const candidates = [
    process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : undefined,
    'java',
    '/opt/homebrew/opt/openjdk/bin/java',
    '/usr/local/opt/openjdk/bin/java',
  ].filter((candidate) => candidate !== undefined);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  const javaHome = spawnSync('/usr/libexec/java_home', ['-v', '1.8+'], { encoding: 'utf8' });
  if (!javaHome.error && javaHome.status === 0) {
    const candidate = join(javaHome.stdout.trim(), 'bin', 'java');
    const probe = spawnSync(candidate, ['-version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return undefined;
}

const java = findJava();
if (!java) {
  console.log(
    'Formal check skipped: no Java runtime found (install one with `brew install openjdk`, or set JAVA_HOME).',
  );
  process.exit(0);
}
if (!existsSync(jar)) {
  console.log(
    `Formal check skipped: ${jar} not found (download it with \`curl -L -o ${jar} https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar\`).`,
  );
  process.exit(0);
}

// Keep TLC's fingerprint/checkpoint files out of the repository.
for (const spec of specs) {
  const config = process.argv[3] ? resolve(process.argv[3]) : spec.replace(/\.tla$/, '.cfg');
  const metaDir = mkdtempSync(join(tmpdir(), 'tla-metadir-'));
  console.log(`Formal check: ${spec}`);
  const result = spawnSync(java, ['-jar', jar, '-metadir', metaDir, '-config', config, spec], {
    stdio: 'inherit',
  });
  rmSync(metaDir, { recursive: true, force: true });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
