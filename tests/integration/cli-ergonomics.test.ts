// CLI ergonomics, scratch mode, multi-line tags, structured help, and cross-repo skill discovery.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseSource } from '../../packages/core/src/syntax/index.ts';

const release = join(new URL('../..', import.meta.url).pathname, 'dist/release');
const cli = join(release, 'bin/visser.cjs');
const work = mkdtempSync(join(tmpdir(), 'visser-ergonomics-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function setupHome(name: string) {
  const root = mkdtempSync(join(work, `${name}-`));
  const home = join(root, 'home');
  const visserHome = join(home, '.visser');
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, VISSER_HOME: visserHome };
  const run = (entry: string, ...args: string[]) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', env, cwd: root });
  expect(run(cli, 'install', '--from-dir', release, '--scope', 'user', '--default').status).toBe(0);
  const shim = join(visserHome, 'bin', 'visser.cjs');
  return { root, home, visserHome, env, shim, run };
}

describe('CLI ergonomics & actionable diagnostics', () => {
  it('accepts a directory path everywhere DOC is expected, supports boolean flags before DOC, and supports --assign-ids', () => {
    const { root, shim, run } = setupHome('scratch');
    const dir = join(root, 'explain-auth');
    // Boolean flag --no-lock before other flags works cleanly.
    const init = run(shim, 'init', dir, '--no-lock', '--kind', 'teaching', '--title', 'Auth flow');
    expect(init.status, init.stderr).toBe(0);

    const sample = join(root, 'auth.ts');
    writeFileSync(sample, 'export function verify(token: string) {\n  return token.length > 0;\n}\n');
    // capture file accepts --doc DIR (directory instead of index.md).
    const cap = run(shim, 'capture', 'file', '--from', sample, '--lines', '1:3', '--kind', 'file', '--doc', dir, '--id', 'src_auth', '--title', 'Verify');
    expect(cap.status, cap.stderr).toBe(0);

    // Append an unmarked paragraph and a multi-line opening block tag.
    const index = join(dir, 'index.md');
    writeFileSync(index, readFileSync(index, 'utf8') + [
      '',
      'The gateway checks the token before forwarding.',
      '',
      '{% graph',
      '  id="g_auth"',
      '  mode="architecture"',
      '  title="Gateway checks tokens"',
      '  question="Which component verifies the token?"',
      '%}',
      '{% node',
      '  id="n_gw"',
      '  label="Gateway"',
      '  role="interface"',
      '  evidence=["src_auth"]',
      '/%}',
      '{% /graph %}',
      '',
    ].join('\n'));

    // check --review DIR (boolean flag before positional DIR) + --assign-ids works in one shot.
    const chk = run(shim, 'check', '--review', '--assign-ids', dir);
    expect(chk.status, chk.stderr).toBe(0);

    // export DIR --out FILE works directly on the unlocked scratch folder via default toolkit.
    const htmlOut = join(root, 'auth.html');
    const exp = run(shim, 'export', dir, '--out', htmlOut);
    expect(exp.status, exp.stderr).toBe(0);
    expect(existsSync(htmlOut)).toBe(true);
    expect(readFileSync(htmlOut, 'utf8')).toContain('Gateway checks tokens');

    // Empty directory without index.md gives an actionable init hint.
    const empty = join(root, 'empty-dir');
    mkdirSync(empty);
    const missing = run(shim, 'check', empty);
    expect(missing.status).toBe(3);
    expect(missing.stderr).toContain('is a directory with no index.md');
    expect(missing.stderr).toContain('visser init');
  });

  it('ids assign prints syntax diagnostics with exit 2 instead of an internal error', () => {
    const { root, shim, run } = setupHome('ids-err');
    const dir = join(root, 'bad');
    expect(run(shim, 'init', dir, '--no-lock', '--kind', 'teaching', '--title', 'Bad').status).toBe(0);
    const index = join(dir, 'index.md');
    writeFileSync(index, readFileSync(index, 'utf8') + '\n<!-- vs:id p_bad -->\n{% note id="n_1" kind="limit" %}\nHi.\n{% /note %}\n');
    const r = run(shim, 'ids', 'assign', dir);
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain('internal error');
    expect(r.stderr).toContain('E_SYNTAX');
    expect(r.stderr).toContain('ids assign refused');
  });

  it('prints grouped --help with Quick workflow and per-command examples', () => {
    const top = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
    expect(top.status).toBe(0);
    expect(top.stdout).toContain('Author & deliver:');
    expect(top.stdout).toContain('Quick workflow');
    const capHelp = spawnSync(process.execPath, [cli, 'capture', '--help'], { encoding: 'utf8' });
    expect(capHelp.status).toBe(0);
    expect(capHelp.stdout).toContain('Examples:');
    expect(capHelp.stdout).toContain('sandbox');
  });

  it('supports direct shebang execution, skill link, and doctor dangling-symlink detection', () => {
    const { home, env, shim, run } = setupHome('skills');
    // Direct execution via #!/usr/bin/env node shebang.
    const direct = spawnSync(cli, ['--version'], { encoding: 'utf8', env });
    expect(direct.status, direct.stderr).toBe(0);
    expect(direct.stdout).toContain('visser ');

    // Create dangling symlinks across hosts like a broken host state.
    const claudeSkills = join(home, '.claude', 'skills');
    const agySkills = join(home, '.gemini', 'config', 'skills');
    const kimiSkills = join(home, '.kimi-code', 'skills');
    const piSkills = join(home, '.pi', 'agent', 'skills');
    mkdirSync(claudeSkills, { recursive: true });
    mkdirSync(agySkills, { recursive: true });
    mkdirSync(kimiSkills, { recursive: true });
    mkdirSync(piSkills, { recursive: true });
    symlinkSync('/nonexistent/visser/skills/visual-explain/wrapper', join(claudeSkills, 'visual-explain'));
    symlinkSync('/nonexistent/visser/skills/visser-visual-explain', join(agySkills, 'visser-visual-explain'));
    symlinkSync('/nonexistent/visser/skills/visser-visual-explain', join(kimiSkills, 'visser-visual-explain'));
    symlinkSync('/nonexistent/visser/skills/visser-visual-explain', join(piSkills, 'visser-visual-explain'));

    // doctor reports the dangling symlinks with a repair command.
    const docRun = run(shim, 'doctor', '--json');
    const report = JSON.parse(docRun.stdout) as { conflicts: string[] };
    expect(report.conflicts.some((c) => c.startsWith('claude-code: dangling skill symlink') && c.includes('visser skill link'))).toBe(true);
    expect(report.conflicts.some((c) => c.startsWith('agy: dangling skill symlink'))).toBe(true);
    expect(report.conflicts.some((c) => c.startsWith('kimi: dangling skill symlink'))).toBe(true);
    expect(report.conflicts.some((c) => c.startsWith('pi: dangling skill symlink'))).toBe(true);

    // skill link --dry-run previews without writing.
    const dry = run(shim, 'skill', 'link', '--host', 'all', '--dry-run');
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toContain('would link (claude-code)');
    expect(dry.stdout).toContain('would link (codex)');
    expect(dry.stdout).toContain('would link (agy)');
    expect(dry.stdout).toContain('would link (kimi)');
    expect(dry.stdout).toContain('would link (pi)');
    expect(existsSync(join(claudeSkills, 'visser-visual-explain'))).toBe(false);

    // skill link creates valid symlinks for all 5 hosts (replacing dangling ones) and warns about the dangling legacy link.
    const linked = run(shim, 'skill', 'link', '--host', 'all');
    expect(linked.status, linked.stderr).toBe(0);
    expect(linked.stderr).toContain('dangling legacy symlink');
    for (const dest of [
      join(home, '.claude', 'skills', 'visser-visual-explain'),
      join(home, '.codex', 'skills', 'visser-visual-explain'),
      join(home, '.gemini', 'config', 'skills', 'visser-visual-explain'),
      join(home, '.kimi-code', 'skills', 'visser-visual-explain'),
      join(home, '.pi', 'agent', 'skills', 'visser-visual-explain'),
    ]) {
      expect(lstatSync(dest).isSymbolicLink()).toBe(true);
      expect(existsSync(join(dest, 'SKILL.md'))).toBe(true);
      expect(readlinkSync(dest)).toContain('visser-visual-explain');
    }

    // --host aliases (antigravity, pi.dev) and env overrides (KIMI_CODE_HOME, PI_CODING_AGENT_DIR) work.
    const customKimi = join(home, 'custom-kimi');
    const customPi = join(home, 'custom-pi');
    const custom = spawnSync(process.execPath, [shim, 'skill', 'link', '--host', 'antigravity,kimi,pi.dev'], {
      encoding: 'utf8',
      env: { ...env, KIMI_CODE_HOME: customKimi, PI_CODING_AGENT_DIR: customPi },
    });
    expect(custom.status, custom.stderr).toBe(0);
    expect(custom.stdout).toContain('linked (agy)');
    expect(custom.stdout).toContain('linked (kimi)');
    expect(custom.stdout).toContain('linked (pi)');
    expect(existsSync(join(customKimi, 'skills', 'visser-visual-explain', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(customPi, 'skills', 'visser-visual-explain', 'SKILL.md'))).toBe(true);

    // --dir links into an arbitrary custom/isolated agent skills directory without touching default hosts.
    const isolatedDir = join(home, 'isolated-profile', 'skills');
    const dirOnly = run(shim, 'skill', 'link', '--dir', isolatedDir);
    expect(dirOnly.status, dirOnly.stderr).toBe(0);
    expect(dirOnly.stdout).toContain('linked (custom)');
    expect(dirOnly.stdout).not.toContain('linked (claude-code)');
    expect(existsSync(join(isolatedDir, 'visser-visual-explain', 'SKILL.md'))).toBe(true);
  });

  it('parses multi-line opening tags with exact spans and still rejects trailing prose on opening lines', () => {
    const good = [
      '---', 'format: visser/1', 'docId: 7e1c2e3f-4b5c-4d6e-8f70-8192a3b4c5d6',
      'title: Multi', 'kind: reference', 'capturedAt: 2026-12-05T00:00:00Z', 'visibility: private', '---', '',
      '<!-- vs:id h_1 -->', '# Multi', '',
      '{% note', '  id="n_1"', '  kind="limit"', '%}', 'One limit.', '{% /note %}', '',
    ].join('\n');
    const ok = parseSource(new TextEncoder().encode(good), 'index.md');
    expect(ok.diagnostics).toEqual([]);
    const note = ok.targets.find((t) => t.id === 'n_1');
    expect(note).toBeDefined();
    expect(new TextDecoder().decode(ok.rawBytes.subarray(note!.startByte, note!.endByte)).trim()).toMatch(/^\{% note[\s\S]*\{% \/note %\}$/);

    const bad = good.replace('%}', '%} stray text');
    const err = parseSource(new TextEncoder().encode(bad), 'index.md');
    expect(err.diagnostics.some((d) => d.code === 'E_SYNTAX')).toBe(true);
  });

  it('install --scope user --default links ~/.local/bin/visser and runs directly without node', () => {
    const { home, env, shim } = setupHome('local-bin');
    const binLink = join(home, '.local', 'bin', 'visser');
    expect(lstatSync(binLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(binLink)).toBe(shim);
    const direct = spawnSync(binLink, ['--version'], { encoding: 'utf8', env });
    expect(direct.status, direct.stderr).toBe(0);
    expect(direct.stdout).toContain('visser ');
  });

  it('npm install -g <release-tgz> installs a working global visser binary with zero prior VISSER_HOME setup', () => {
    const repoRoot = new URL('../..', import.meta.url).pathname;
    const tgz = join(repoRoot, 'dist', 'visser-0.0.0.tgz');
    if (!existsSync(tgz)) {
      const pack = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'pack-npm.mjs')], { encoding: 'utf8', cwd: repoRoot });
      expect(pack.status, pack.stderr).toBe(0);
    }
    expect(existsSync(tgz)).toBe(true);
    const root = mkdtempSync(join(work, 'npm-global-'));
    const prefix = join(root, 'prefix');
    const emptyHome = join(root, 'home');
    mkdirSync(emptyHome, { recursive: true });
    const env = { ...process.env, HOME: emptyHome, VISSER_HOME: join(emptyHome, '.visser') };
    const installed = spawnSync('npm', ['install', '-g', '--prefix', prefix, tgz], { encoding: 'utf8', env, cwd: root });
    expect(installed.status, installed.stderr).toBe(0);
    const visserBin = join(prefix, 'bin', 'visser');
    expect(existsSync(visserBin)).toBe(true);

    // Works immediately on an empty VISSER_HOME with no `visser install` step.
    const ver = spawnSync(visserBin, ['--version'], { encoding: 'utf8', env, cwd: root });
    expect(ver.status, ver.stderr).toBe(0);
    expect(ver.stdout).toContain('visser ');

    const docDir = join(root, 'quick-doc');
    const init = spawnSync(visserBin, ['init', docDir, '--no-lock', '--kind', 'teaching', '--title', 'Quick'], { encoding: 'utf8', env, cwd: root });
    expect(init.status, init.stderr).toBe(0);
    const outHtml = join(root, 'quick.html');
    const exp = spawnSync(visserBin, ['export', docDir, '--assign-ids', '--out', outHtml], { encoding: 'utf8', env, cwd: root });
    expect(exp.status, exp.stderr).toBe(0);
    expect(existsSync(outHtml)).toBe(true);
  });
});
