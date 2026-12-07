import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const candidates = [
  path.resolve(projectRoot, 'node_modules', '.bin', 'evenhub'),
  path.resolve(projectRoot, '..', 'node_modules', '.bin', 'evenhub'),
];
const evenhubBin = candidates.find((p) => existsSync(p)) ?? 'evenhub';

const child = spawn(
  evenhubBin,
  ['pack', 'app.json', './dist', '-o', 'evenbetteragent.ehpk', '--sdk-ver', '0.0.16'],
  {
    cwd: projectRoot,
    stdio: 'inherit',
  },
);

child.on('error', (err) => {
  console.error(`Failed to run evenhub CLI (${err.message}).`);
  process.exit(1);
});

child.on('exit', (code) => process.exit(code ?? 0));
