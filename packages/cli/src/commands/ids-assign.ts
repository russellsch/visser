// `visser ids assign DOC [--check]` (§6.3, §17.1). Inserts missing markers;
// `--check` reports what would change without writing.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { assignIds, parseSource } from '../../../core/src/syntax/index.ts';
import { CliError, EXIT, type ParsedArgs, printDiagnostics, resolveDocPath } from '../cli-util.ts';

/** Assign missing block IDs in place, or throw a structured CliError with diagnostics on syntax errors. */
export function assignMissingIds(docPath: string, checkOnly = false): { added: string[] } {
  let original: Buffer;
  try {
    original = readFileSync(docPath);
  } catch {
    throw new CliError('E_SOURCE_UNAVAILABLE', `cannot read ${docPath}`, EXIT.unavailable);
  }
  let result;
  try {
    result = assignIds(new Uint8Array(original), (n) => new Uint8Array(randomBytes(n)));
  } catch {
    const parsed = parseSource(new Uint8Array(original), basename(docPath));
    const errors = parsed.diagnostics.filter((d) => d.severity === 'error' && d.code !== 'E_ID_MISSING');
    if (errors.length > 0) {
      printDiagnostics(errors.slice(0, 5), false);
      const more = errors.length > 5 ? ` (${errors.length - 5} more; run \`visser check ${docPath}\` to see all)` : '';
      throw new CliError('E_SYNTAX', `ids assign refused: fix ${errors.length} error(s) above first${more}`, EXIT.invalid);
    }
    throw new CliError('E_SYNTAX', `ids assign refused on ${docPath}; run \`visser check ${docPath}\` for details`, EXIT.invalid);
  }
  if (result.added.length === 0 || checkOnly) return { added: result.added };
  // Write through a temporary file in the same directory, then rename.
  const tmp = join(dirname(docPath), `.${basename(docPath)}.${process.pid}.tmp`);
  writeFileSync(tmp, result.bytes, { flag: 'wx' });
  renameSync(tmp, docPath);
  return { added: result.added };
}

export async function runIdsAssign(args: ParsedArgs): Promise<number> {
  const raw = args.positional[0];
  if (!raw) throw new CliError('E_USAGE', 'usage: visser ids assign DOC [--check]', EXIT.invalid);
  const doc = resolveDocPath(raw);
  const checkOnly = args.flags.has('check');
  const { added } = assignMissingIds(doc, checkOnly);
  if (added.length === 0) {
    process.stdout.write('no missing IDs\n');
    return EXIT.ok;
  }
  if (checkOnly) {
    process.stdout.write(`${added.length} block(s) need IDs; run \`visser ids assign ${raw}\`\n`);
    return EXIT.invalid;
  }
  process.stdout.write(`added ${added.length} ID(s): ${added.join(', ')}\n`);
  return EXIT.ok;
}
