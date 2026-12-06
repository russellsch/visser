// Visser CLI entry (§17.1). Phase 0 implements init, ids assign, check, and
// export --format markdown. Every other public command exits 3 with E_UNSUPPORTED.
import type { Diagnostic } from '../../core/src/types.ts';
import { runInit } from './commands/init.ts';
import { runIdsAssign } from './commands/ids-assign.ts';
import { runCheck } from './commands/check.ts';
import { runExport } from './commands/export.ts';
import { runBuild } from './commands/build.ts';
import { runServe } from './commands/serve.ts';
import { runRefs } from './commands/refs.ts';
import { runCapture } from './commands/capture.ts';
import { runFork } from './commands/fork.ts';
import { runInstall } from './commands/install.ts';
import { runTrust } from './commands/trust.ts';
import { runDoctor } from './commands/doctor.ts';
import { runSkill } from './commands/skill.ts';
import { runUpgrade } from './commands/upgrade.ts';
import { runCatalogue } from './commands/catalogue.ts';
import { runExtension } from './commands/extension.ts';
import { CliError, EXIT, exitCodeFor, parseArgs, printDiagnostics } from './cli-util.ts';
import { HashError } from '../../core/src/model/hash.ts';
import { bundledReleaseDir, verifyRelease } from './toolkit.ts';

const DEFERRED = new Map<string, string>([
  ['vendor', 'after v1'], ['content', 'after v1'],
]);

type CommandHelp = {
  group: 'Author & deliver' | 'Reference & edit' | 'Install & maintain';
  usage: string;
  summary: string;
  examples?: string[];
  notes?: string[];
};

const COMMAND_HELP: Record<string, CommandHelp> = {
  init: {
    group: 'Author & deliver',
    usage: 'visser init PATH --kind KIND --title TITLE [--must-understand TEXT]... [--toolkit-dir DIR] [--no-lock]',
    summary: 'Create a new explanation bundle at PATH/index.md.',
    examples: [
      'visser init docs/explanations/queue --kind teaching --title "Bounded queue"',
      'visser init /tmp/explain-auth --kind teaching --title "Auth flow" --no-lock',
    ],
    notes: [
      'KIND: architecture | plan | root-cause | teaching | decision | reference.',
      '--no-lock creates a scratch/dev bundle without visser.lock.json (private runs use the default toolkit).',
    ],
  },
  ids: {
    group: 'Author & deliver',
    usage: 'visser ids assign DOC [--check]',
    summary: 'Insert missing <!-- vs:id ... --> markers before unmarked top-level blocks.',
    examples: ['visser ids assign docs/explanations/queue'],
    notes: ['DOC accepts a bundle directory or path/to/index.md. Custom tags use id="..." instead of markers.'],
  },
  capture: {
    group: 'Author & deliver',
    usage: 'visser capture git --repo DIR --file PATH --lines START:END --doc DOC --id ID --title TITLE | capture file --from PATH --kind KIND --doc DOC --id ID --title TITLE',
    summary: 'Capture source code or file excerpts with SHA-256 provenance into DOC.',
    examples: [
      'visser capture git --repo . --file src/queue.ts --lines 10:42 --doc docs/explanations/queue --id src_q --title "Queue put"',
      'visser capture file --from src/queue.ts --lines 10:42 --kind file --doc docs/explanations/queue --id src_q --title "Queue put"',
    ],
    notes: ['--doc accepts a bundle directory or path/to/index.md. If git is blocked by a sandbox (EPERM), use `capture file`.'],
  },
  check: {
    group: 'Author & deliver',
    usage: 'visser check DOC [--assign-ids] [--review] [--verify-origins [--repo-map LABEL=PATH]] [--release] [--json]',
    summary: 'Validate syntax, IDs, references, math, and evidence hashes.',
    examples: ['visser check docs/explanations/queue --assign-ids --review'],
    notes: ['DOC accepts a bundle directory or path/to/index.md. --review emits advisory warnings only.'],
  },
  build: {
    group: 'Author & deliver',
    usage: 'visser build DOC [--out DIR] [--assign-ids] [--allow-layout-fallback] [--allow-extension-fallback] [--toolkit-dir DIR | --dev-toolkit DIR]',
    summary: 'Compile DOC into a static HTML/SVG snapshot under .visser/output.',
    examples: ['visser build docs/explanations/queue --assign-ids'],
  },
  export: {
    group: 'Author & deliver',
    usage: 'visser export DOC [--format html] --out FILE [--assign-ids] | DOC|--collection FILE --format site --out DIR | DOC --format markdown [--out FILE]',
    summary: 'Export a standalone HTML file (default), a static site, or a Markdown projection.',
    examples: [
      'visser export docs/explanations/queue --out queue.html',
      'visser export docs/explanations/queue --format site --out site/',
    ],
    notes: ['--format html writes one self-contained HTML file that opens directly from disk.'],
  },
  serve: {
    group: 'Author & deliver',
    usage: 'visser serve DOC [--port N] [--host H] [--public-origin URL] [--base-path P] [--cache-private] [--watch]',
    summary: 'Build and serve DOC locally on 127.0.0.1:4310.',
    examples: ['visser serve docs/explanations/queue --watch'],
  },
  refs: {
    group: 'Reference & edit',
    usage: 'visser refs show DOC TARGET_ID | resolve --packet FILE | refresh --packet FILE | replace --packet FILE --replacement FILE --expected-revision REV | retire ...',
    summary: 'Inspect, resolve, and perform guarded edits on individual targets via visser-ref/1 packets.',
  },
  fork: {
    group: 'Reference & edit',
    usage: 'visser fork DOC DEST [--root DIR] [--json]',
    summary: 'Copy a document bundle to DEST with a fresh docId.',
  },
  catalogue: {
    group: 'Reference & edit',
    usage: 'visser catalogue list | show NAME [--part guide|template|schema] [--toolkit-dir DIR | --dev-toolkit DIR] [--json]',
    summary: 'List visual patterns or print a pattern guide, template, or attribute schema.',
    examples: ['visser catalogue list', 'visser catalogue show flowchart --part template'],
  },
  skill: {
    group: 'Reference & edit',
    usage: 'visser skill show [--doc PATH] [--toolkit-dir DIR | --dev-toolkit DIR] [--json] | visser skill link [--host claude-code|codex|agy|kimi|pi|all] [--dir DIR] [--dry-run]',
    summary: 'Print the pinned agent skill or link it into Claude Code, Codex, Antigravity (agy), Kimi Code, Pi (pi.dev), or a custom skills directory.',
    examples: [
      'visser skill link --host all --dry-run',
      'visser skill link --host agy,kimi,pi',
      'visser skill link --dir ~/.local/share/my-agent/skills',
    ],
  },
  install: {
    group: 'Install & maintain',
    usage: 'visser install --from-dir DIR | --archive FILE [--sha256 DIGEST] | --from-release OWNER/REPO --version V --sha256 DIGEST --scope user|repo [--default] [--root DIR] [--json]',
    summary: 'Install a verified Visser toolkit release.',
  },
  upgrade: {
    group: 'Install & maintain',
    usage: 'visser upgrade DOC --to DIGEST [--allow-downgrade] [--dry-run] [--json]',
    summary: 'Update a document lockfile to an installed toolkit digest and rebuild.',
  },
  trust: {
    group: 'Install & maintain',
    usage: 'visser trust toolkit DIGEST [--revoke] [--json]',
    summary: 'Add or revoke a trusted toolkit digest in ~/.visser/trust.json.',
  },
  doctor: {
    group: 'Install & maintain',
    usage: 'visser doctor [--doc DOC] [--json]',
    summary: 'Diagnose Node, VISSER_HOME, shim, toolkits, skill symlinks, and port 4310.',
  },
  extension: {
    group: 'Install & maintain',
    usage: 'visser extension install --from-dir DIR --scope user|repo | inspect DIR|DIGEST | trust DIGEST [--revoke] | pin DOC DIGEST',
    summary: 'Install, inspect, trust, and pin build-time component extensions.',
  },
};
const USAGE_BY_COMMAND = new Map(Object.entries(COMMAND_HELP).map(([k, v]) => [k, v.usage]));

function helpText(command?: string): string {
  const entry = command !== undefined ? COMMAND_HELP[command] : undefined;
  if (entry) {
    const lines = [`usage: ${entry.usage}`, '', entry.summary];
    if (entry.examples?.length) lines.push('', 'Examples:', ...entry.examples.map((e) => `  ${e}`));
    if (entry.notes?.length) lines.push('', 'Notes:', ...entry.notes.map((n) => `  ${n}`));
    return lines.join('\n') + '\n';
  }
  const groups: Array<CommandHelp['group']> = ['Author & deliver', 'Reference & edit', 'Install & maintain'];
  const lines = ['usage: visser COMMAND [ARGS]'];
  for (const group of groups) {
    lines.push('', `${group}:`);
    for (const [, info] of Object.entries(COMMAND_HELP)) {
      if (info.group === group) lines.push(`  ${info.usage}`);
    }
  }
  lines.push(
    '',
    'Quick workflow (DOC accepts a folder or path/to/index.md):',
    '  visser init DOC --kind teaching --title "Title" [--no-lock]',
    '  visser check DOC --assign-ids [--review]',
    '  visser export DOC --out page.html',
    '  visser serve DOC',
    '',
    'visser help COMMAND, or visser COMMAND --help, prints details for one command. visser --version prints the toolkit.',
    '',
  );
  return lines.join('\n');
}

function versionText(): string {
  const dir = bundledReleaseDir();
  if (!dir) return 'visser (source, not a release: no version)\n';
  const release = verifyRelease(dir);
  return `visser ${release.version}\n  toolkit: ${release.sha256}\n  release: ${release.dir}\n`;
}

/** File system errors that the user can fix: a diagnostic, not a stack trace (install-pressure-1, m2). */
const USER_FS_ERRORS = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT']);

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === '--version' || command === 'version') {
      process.stdout.write(versionText());
      return EXIT.ok;
    }
    if (command === 'help' || command === '--help' || command === '-h') {
      process.stdout.write(helpText(rest[0]));
      return EXIT.ok;
    }
    if (command !== undefined && USAGE_BY_COMMAND.has(command) && (rest.includes('--help') || rest.includes('-h'))) {
      process.stdout.write(helpText(command));
      return EXIT.ok;
    }
    switch (command) {
      case 'init':
        return await runInit(parseArgs(rest));
      case 'ids':
        if (rest[0] !== 'assign') throw new CliError('E_USAGE', 'usage: visser ids assign DOC [--check]', EXIT.invalid);
        return await runIdsAssign(parseArgs(rest.slice(1)));
      case 'check':
        return await runCheck(parseArgs(rest));
      case 'export':
        return await runExport(parseArgs(rest));
      case 'build':
        return await runBuild(parseArgs(rest));
      case 'serve':
        return await runServe(parseArgs(rest));
      case 'refs':
        return await runRefs(parseArgs(rest));
      case 'capture':
        return await runCapture(parseArgs(rest));
      case 'fork':
        return await runFork(parseArgs(rest));
      case 'install':
        return await runInstall(parseArgs(rest));
      case 'trust':
        return await runTrust(parseArgs(rest));
      case 'doctor':
        return await runDoctor(parseArgs(rest));
      case 'skill':
        return await runSkill(parseArgs(rest));
      case 'upgrade':
        return await runUpgrade(parseArgs(rest));
      case 'catalogue':
        return await runCatalogue(parseArgs(rest));
      case 'extension':
        return await runExtension(parseArgs(rest));
      case undefined:
        process.stdout.write(helpText());
        return EXIT.invalid;
      default: {
        const phase = DEFERRED.get(command);
        const diagnostic: Diagnostic = phase
          ? { code: 'E_UNSUPPORTED', severity: 'error', message: `\`${command}\` is not implemented yet (planned for ${phase}).` }
          : { code: 'E_USAGE', severity: 'error', message: `unknown command \`${command}\`` };
        printDiagnostics([diagnostic], rest.includes('--json'));
        return phase ? EXIT.unavailable : EXIT.invalid;
      }
    }
  } catch (error) {
    if (error instanceof CliError) {
      printDiagnostics([{ code: error.code, severity: 'error', message: error.message }], rest.includes('--json'));
      return error.exitCode;
    }
    // A HashError that no command caught (for example E_USAGE from VISSER_HOME).
    if (error instanceof HashError) {
      const diagnostic = { code: error.code, severity: 'error' as const, message: error.message };
      printDiagnostics([diagnostic], rest.includes('--json'));
      return exitCodeFor([diagnostic]);
    }
    const errno = error as NodeJS.ErrnoException;
    if (errno.code && USER_FS_ERRORS.has(errno.code)) {
      const where = errno.path ? ` ${errno.path}` : '';
      const why = errno.code === 'ENOSPC' || errno.code === 'EDQUOT' ? 'no space left' : errno.code === 'EROFS' ? 'read-only file system' : 'permission denied';
      printDiagnostics([{ code: 'E_SOURCE_UNAVAILABLE', severity: 'error', message: `cannot write${where}: ${why} (${errno.code}); check the folder, or set VISSER_HOME to a writable absolute path` }], rest.includes('--json'));
      return EXIT.unavailable;
    }
    process.stderr.write(`internal error: ${(error as Error).stack ?? String(error)}\n`);
    return EXIT.internal;
  }
}
