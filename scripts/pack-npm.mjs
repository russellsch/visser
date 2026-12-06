// Pack dist/release into a self-contained npm tarball (`dist/visser-VERSION.tgz`)
// for `npm install -g visser-VERSION.tgz` (or GitHub Release URL) without
// publishing to the public npm registry.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = join(root, 'dist', 'release');
if (!existsSync(join(releaseDir, 'release.json'))) {
  throw new Error('dist/release/release.json is missing; run `npm run build` first');
}

const manifest = JSON.parse(readFileSync(join(releaseDir, 'release.json'), 'utf8'));
const version = manifest.version || '0.0.0';
const staging = mkdtempSync(join(tmpdir(), 'visser-npm-pack-'));

try {
  mkdirSync(join(staging, 'bin'), { recursive: true });
  copyFileSync(join(releaseDir, 'bin', 'shim.cjs'), join(staging, 'bin', 'shim.cjs'));
  chmodSync(join(staging, 'bin', 'shim.cjs'), 0o755);
  cpSync(releaseDir, join(staging, 'release'), { recursive: true });

  const pkg = {
    name: 'visser',
    version,
    description: 'Compile source-grounded technical explanations into interactive static web pages.',
    bin: { visser: 'bin/shim.cjs' },
    engines: { node: '>=24' },
    files: ['bin/shim.cjs', 'release'],
  };
  writeFileSync(join(staging, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

  const outDir = join(root, 'dist');
  mkdirSync(outDir, { recursive: true });
  const pack = spawnSync('npm', ['pack', '--pack-destination', outDir], {
    cwd: staging,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (pack.status !== 0) {
    throw new Error(`npm pack failed (exit ${pack.status}): ${pack.stderr || pack.stdout}`);
  }
  const tgzName = pack.stdout.trim().split('\n').pop()?.trim() ?? `visser-${version}.tgz`;
  const tgzPath = join(outDir, tgzName);
  const sha256 = createHash('sha256').update(readFileSync(tgzPath)).digest('hex');
  writeFileSync(`${tgzPath}.sha256`, `${sha256}  ${tgzName}\n`);
  process.stdout.write(`packed ${tgzPath}\n  sha256: ${sha256}\ninstall on any machine with:\n  npm install -g ${tgzPath}\n`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
