import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const local = join(homedir(), '.screenlab', 'axe-2.2.0', 'axe');
export const executable = process.env.SCREENLAB_AXE || (existsSync(local) ? local : 'axe');
export async function axe(...args) {
  return runBridge(promisify(execFile), args);
}
export async function runBridge(run, args) {
  // A cold simulator can stall during navigation. Only retry observations.
  const read = ['describe-ui', 'displays', 'screenshot'].includes(args[0]);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return (await run(executable, args, { timeout: read ? 60000 : 45000, maxBuffer: 8 * 1024 * 1024 }))
        .stdout;
    } catch (e) {
      if (e.code === 'ENOENT')
        throw Error('Install AXe with brew install cameroncooke/axe/axe or choose Live preview.');
      if (read && attempt === 0 && (e.killed || e.signal === 'SIGTERM' || e.code === 'ETIMEDOUT'))
        continue;
      throw Error(
        (
          e.stderr ||
          'iOS ' + args[0] + (e.killed ? ' timed out. Check the simulator and refresh.' : ' failed.')
        ).slice(0, 400),
      );
    }
  }
}

export function rows(raw) {
  const result = [];
  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const label = node.AXLabel ?? node.label ?? node.title;
    const id = node.AXUniqueId ?? node.identifier ?? node.AXIdentifier;
    const value = node.AXValue ?? node.value;
    const role = node.type ?? node.role;
    if (label || id || value) result.push({ role, label, id, value });
    walk(node.children);
  }
  walk(JSON.parse(raw));
  return result;
}
export async function interact(call, s) {
  const locator = s.selector ? ['--id', s.selector] : ['--label', s.text];
  if (s.action === 'inspect') return;
  if (s.action === 'simulate') {
    const args = {
      light: ['--appearance', 'light'],
      dark: ['--appearance', 'dark'],
      'reduce-motion': ['--reduce-motion', 'on'],
      'normal-motion': ['--reduce-motion', 'off'],
      'large-text': ['--text-size', 'accessibility-large'],
      'default-text': ['--text-size', 'large'],
    }[s.value];
    if (!args) throw Error('Unsupported iOS condition');
    await call('settings', 'set', ...args);
    await wait(800);
    return;
  }
  if (s.action === 'expect') {
    for (let i = 0; i < 6; i++) {
      const items = rows(await call('describe-ui', '--minimal-keys'));
      if (items.some((r) => (s.selector ? r.id === s.selector : r.label === s.text))) return;
      await wait(400);
    }
    throw Error('Expected iOS element was not visible');
  }
  if (s.action === 'tap') await call('tap', '-x', String(s.x), '-y', String(s.y));
  else if (s.action === 'click' || s.action === 'fill') {
    if (locator[1]?.startsWith('-') || s.value?.startsWith('-'))
      throw Error('Leading dash unsupported on iOS');
    await call('tap', ...locator, '--wait-timeout', '6');
    if (s.action === 'fill') {
      await wait(400);
      await call('type', s.value);
    }
  } else if (s.action === 'scroll')
    await call('gesture', s.value === 'down' ? 'scroll-up' : 'scroll-down');
  else throw Error('Unsupported simulator action');
  await wait(650);
}
