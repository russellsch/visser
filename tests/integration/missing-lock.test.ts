// A bundle without visser.lock.json (dogfood P6): the error tells the user to
// restore the lock or pass a development toolkit, never to run `init`, which
// refuses an existing bundle.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const release = join(new URL('../..', import.meta.url).pathname, 'dist/release');
const cli = join(release, 'bin/visser.cjs');

describe('a bundle without a lock', () => {
  it('private commands fall back to the default toolkit while release/public commands refuse without advising init', () => {
    const root = mkdtempSync(join(tmpdir(), 'visser-nolock-'));
    const env = { ...process.env, VISSER_HOME: join(root, 'home') };
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    const run = (entry: string, ...args: string[]) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', env, cwd: repo });
    const bundle = join(repo, 'docs', 'explanations', 'notes');
    expect(run(cli, 'init', bundle, '--kind', 'teaching', '--title', 'Notes').status).toBe(0);
    rmSync(join(bundle, 'visser.lock.json'));
    const doc = join(bundle, 'index.md');
    expect(run(cli, 'install', '--from-dir', release, '--scope', 'user', '--default').status).toBe(0);
    const shim = join(root, 'home', 'bin', 'visser.cjs');
    // Private local runs fall back to the installed default toolkit with a warning.
    const privBuild = run(shim, 'build', bundle);
    expect(privBuild.status, privBuild.stderr).toBe(0);
    expect(privBuild.stderr).toContain('W_NO_LOCK');
    expect(run(shim, 'check', bundle).status).toBe(0);
    // Release check and public export still require visser.lock.json.
    for (const [entry, ...cmd] of [[shim, 'check', doc, '--release'], [shim, 'export', doc, '--audience', 'public', '--out', join(root, 'pub.html')]] as const) {
      const r = run(entry, ...cmd);
      expect(r.status, `${cmd.join(' ')}: ${r.stderr}`).toBe(3);
      expect(r.stderr).toContain('E_TOOLKIT_MISSING');
      expect(r.stderr).toContain('restore visser.lock.json from version control, or pass --dev-toolkit DIR');
      expect(r.stderr).not.toMatch(/run `visser init`/);
    }
    // --dev-toolkit still works explicitly.
    expect(run(cli, 'build', doc, '--dev-toolkit', release).status).toBe(0);
  });
});
