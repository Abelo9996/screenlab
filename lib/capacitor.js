import { cp, lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function devURL(input) {
  const url = new URL(input);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error('Use a trusted loopback HTTP(S) URL for --live-url');
  return url.href;
}

// Never rewrite the source build, including when installation fails.
export async function installLive(path, input, install) {
  const url = devURL(input);
  const tmp = await mkdtemp(join(tmpdir(), 'screenlab-live-'));
  try {
    const copy = join(tmp, 'Live.app');
    if (!(await lstat(path)).isDirectory()) throw Error('Expected a simulator .app directory');
    await cp(path, copy, { recursive: true, verbatimSymlinks: true });
    const file = join(copy, 'capacitor.config.json');
    if (!(await lstat(file).catch(() => null))?.isFile())
      throw Error('--live-url needs a Capacitor simulator build with capacitor.config.json');
    const config = JSON.parse(await readFile(file, 'utf8'));
    config.server = { ...config.server, url };
    await writeFile(file, JSON.stringify(config));
    await install(copy);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
