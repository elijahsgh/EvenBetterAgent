import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function resolveFirstExisting(candidates) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const viteEntry = resolveFirstExisting([
  path.resolve(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
  path.resolve(projectRoot, '..', 'node_modules', 'vite', 'bin', 'vite.js'),
]);

const simEntry = resolveFirstExisting([
  path.resolve(projectRoot, 'node_modules', '@evenrealities', 'evenhub-simulator', 'bin', 'index.js'),
  path.resolve(projectRoot, '..', 'node_modules', '@evenrealities', 'evenhub-simulator', 'bin', 'index.js'),
]);

const host = process.env.HOST || '127.0.0.1';
const port = process.env.PORT || '5175';
const url = `http://${host}:${port}/`;

let sim = null;
let viteExited = false;
let shuttingDown = false;

const vite = viteEntry
  ? spawn(process.execPath, [viteEntry, '--host', host, '--port', port, '--strictPort'], {
      cwd: projectRoot,
      stdio: 'inherit',
    })
  : spawn('npx', ['vite', '--host', host, '--port', port, '--strictPort'], {
      cwd: projectRoot,
      stdio: 'inherit',
    });

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (sim && !sim.killed) sim.kill('SIGTERM');
  if (!vite.killed) vite.kill('SIGTERM');
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

vite.on('exit', (code) => {
  viteExited = true;
  if (!shuttingDown) {
    shutdown(code ?? 0);
  }
});

async function waitForServer(targetUrl, retries = 40) {
  for (let i = 0; i < retries; i++) {
    if (viteExited) return false;
    try {
      const res = await fetch(targetUrl);
      if (res.ok) return true;
    } catch {
      // Wait for Vite to come up
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const ready = await waitForServer(url);
if (!ready) {
  if (!viteExited) {
    console.error(`Timed out waiting for Vite server at ${url}`);
  }
  shutdown(1);
}

const extraArgs = process.argv.slice(2);
if (simEntry) {
  sim = spawn(process.execPath, [simEntry, url, ...extraArgs], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
} else {
  sim = spawn('evenhub-simulator', [url, ...extraArgs], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
}

sim.on('error', (err) => {
  console.error(
    `Failed to start @evenrealities/evenhub-simulator (${err.message}). Install it locally or in the parent workspace.`,
  );
  shutdown(1);
});

sim.on('exit', (code) => shutdown(code ?? 0));
