// Executable entry: the release bundle runs this file; tests import main.ts.
import { join } from 'node:path';
import { setMathWorkerPath } from '../../core/src/math/validate.ts';
import { main } from './main.ts';
import { ignoreClosedPipes } from './cli-util.ts';
import { bundledReleaseDir } from './toolkit.ts';

const release = bundledReleaseDir();
if (release) setMathWorkerPath(join(release, 'workers', 'math-validate.cjs'));

ignoreClosedPipes();
main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
