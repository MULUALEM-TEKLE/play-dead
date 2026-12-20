import { spawn } from 'node:child_process';
import path from 'node:path';
import electron from 'electron';
import './build-renderer.mjs';

// Launch the installed binary directly, including on Windows. Pass arguments
// as separate values so paths with spaces and capture flags survive unchanged.
const child = spawn(electron, ['.', ...process.argv.slice(2)], {
  cwd: path.resolve(import.meta.dirname, '..'),
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => child.kill(signal));
}
child.on('close', code => { process.exitCode = code ?? 1; });
