import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanSession } from '../signal/session.mjs';

const filename = /^round-\d{17}\.json$/;
const directory = fileURLToPath(new URL('../../_/private', import.meta.url));

export async function saveSession(data) {
  const content = JSON.stringify(cleanSession(data));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid session directory');
  const name = 'round-' + new Date().toISOString().replace(/\D/g, '') + '.json';
  const file = path.join(directory, name);
  const partial = file + '.part';
  try {
    await writeFile(partial, content, { mode: 0o600, flag: 'wx' });
    await rename(partial, file);
    return name;
  } catch {
    await unlink(partial).catch(() => {});
    throw new Error('Could not save session');
  }
}

export async function loadSession(name) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error();
    name ||= (await readdir(directory)).filter(file => filename.test(file)).sort().at(-1);
    if (!filename.test(name)) throw new Error();
    const file = path.join(directory, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 48 * 1024 * 1024) throw new Error();
    return { name, data: cleanSession(JSON.parse(await readFile(file, 'utf8'))) };
  } catch {
    // JSON parser messages may contain parts of the input.
    throw new Error('No valid recording found in _/private');
  }
}
