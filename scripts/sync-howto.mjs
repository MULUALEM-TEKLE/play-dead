import { readFile, writeFile } from 'node:fs/promises';
import { HOWTO_URL } from '../src/howto.cjs';

if (new URL(HOWTO_URL).protocol !== 'https:') throw new Error('Use an HTTPS setup link.');
for (const name of ['README.md', 'docs/DEV-POST.md']) {
  const file = new URL('../' + name, import.meta.url);
  const markdown = await readFile(file, 'utf8');
  const reference = /^\[howto\]: \S+$/m;
  if (!reference.test(markdown)) throw new Error('Missing [howto] reference in ' + name);
  await writeFile(file, markdown.replace(reference, () => '[howto]: ' + HOWTO_URL));
}
