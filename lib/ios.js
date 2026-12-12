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
      if (args.includes('--agent') && e.stdout) {
        let reply;
        try {
          reply = JSON.parse(e.stdout);
        } catch {}
        if (reply?.error?.code) {
          const { code, message } = reply.error;
          const receipt = reply.data?.receipt ?? reply.data?.action;
          const error = Error(('AXe ' + code + ': ' + message).slice(0, 400));
          error.keyboardMissing =
            args[0] === 'type' &&
            code === 'targetChanged' &&
            /^The keyboard did not appear after tapping the web field, so nothing was typed[.]/.test(
              message,
            ) &&
            receipt?.cleanup !== 'uncertain' &&
            !reply.data?.quarantine &&
            !reply.quarantine;
          // Never reissue an ambiguous tap or a multi-phase type command.
          error.refused =
            args[0] === 'tap' &&
            receipt?.enqueuedEventCount === 0 &&
            receipt.cleanup !== 'uncertain' &&
            !reply.data?.quarantine &&
            !reply.quarantine &&
            [
              'screenChanged',
              'targetChanged',
              'targetCovered',
              'targetMissing',
              'snapshotExpired',
              'snapshotMissing',
              'busy',
            ].includes(code);
          if (process.env.GITHUB_ACTIONS && args[0] === 'tap')
            console.error(
              'WebKit refusal',
              code,
              'events',
              receipt?.enqueuedEventCount,
              'cleanup',
              receipt?.cleanup,
              'retry eligible',
              error.refused,
            );
          throw error;
        }
      }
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
    const frame = node.frame ?? node.AXFrame;
    if (label || id || value)
      result.push({ role, label, id, value, ...(frame && typeof frame === 'object' ? { frame } : {}) });
    walk(node.children);
  }
  walk(JSON.parse(raw));
  const seen = new Set();
  return result.filter((row) => {
    if (!/^(AX)?(Slider|ScrollBar)$/i.test(row.role)) return true;
    const key = JSON.stringify(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const normalizeLabel = (value) =>
  value
    ?.toString()
    .normalize('NFC')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\s+/gu, ' ')
    .trim();
async function inputAtCursor(call, s) {
  if (s.clear) await call('key-combo', '--modifiers', '227', '--key', '4');
  if (s.clear && !s.value) return call('key', '42');
  return call('type', s.value);
}
export async function interact(call, s, hybrid = false) {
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
    return;
  }
  if (s.action === 'expect') {
    for (let i = 0; i < 6; i++) {
      const observation = await observe(call, hybrid);
      const { items } = observation;
      if (
        items.some(
          (r) =>
            (s.selector ? r.id === s.selector : normalizeLabel(r.label) === normalizeLabel(s.text)) &&
            (s.value === undefined || r.value === s.value),
        )
      )
        return observation;
      await wait(400);
    }
    throw Error(
      s.value === undefined
        ? 'Expected iOS element was not visible. It may be off screen. Scroll or swipe and retry.'
        : 'Expected iOS field value was not observed. Check focus and the current screenshot before continuing.',
    );
  }
  if (s.action === 'type') {
    if (s.value.startsWith('-')) throw Error('Leading dash unsupported on iOS');
    return inputAtCursor(call, s);
  }
  if (s.action === 'key') {
    const key = { return: 40, enter: 40, delete: 42, backspace: 42 }[s.value.toLowerCase()];
    if (typeof key !== 'number') throw Error('Use return or delete on iOS');
    return call('key', String(key));
  }
  if (s.action === 'home') return call('button', 'home');
  if (s.action === 'back') return call('gesture', 'swipe-from-left-edge');
  if (['swipe', 'drag'].includes(s.action) || (s.action === 'scroll' && s.distance)) {
    const y = s.action === 'scroll' ? s.y + (s.value === 'down' ? -1 : 1) * s.distance : s.endY;
    if (y < 0) throw Error('Scroll ends outside screen');
    return call(
      s.action === 'drag' ? 'drag' : 'swipe',
      '--start-x',
      String(s.x),
      '--start-y',
      String(s.y),
      '--end-x',
      String(s.endX ?? s.x),
      '--end-y',
      String(y),
      '--duration',
      String((s.ms ?? 350) / 1000),
    );
  }
  if (s.action === 'tap') await call('tap', '-x', String(s.x), '-y', String(s.y));
  else if (s.action === 'click' || s.action === 'fill') {
    if (locator[1]?.startsWith('-') || s.value?.startsWith('-'))
      throw Error('Leading dash unsupported on iOS');
    if (s.iosPoint) {
      // An explicit, reviewed point replaces the iOS locator for this step only.
      // Never issue a second input following a failed label action.
      const { items } = await observe(call, hybrid);
      if (!items.some((r) => normalizeLabel(r.label) === normalizeLabel(s.text)))
        throw Error('The expected label is no longer visible. Check the iOS point again.');
      await call('tap', '-x', String(s.iosPoint.x), '-y', String(s.iosPoint.y));
      if (s.action === 'fill') await inputAtCursor(call, s);
      return;
    }
    if (hybrid && !s.selector && (await webAction(call, s))) return;
    try {
      await call('tap', ...locator, '--wait-timeout', '6');
    } catch (e) {
      if (/no accessibility element matched|no element found/i.test(e.message))
        throw Error('Control may be off screen. Scroll or swipe, then refresh and retry. ' + e.message);
      throw e;
    }
    if (s.action === 'fill') await inputAtCursor(call, s);
  } else if (s.action === 'scroll')
    await call('gesture', s.value === 'down' ? 'scroll-up' : 'scroll-down');
  else throw Error('Unsupported simulator action');
}

// AXe compact reading snapshots carry live, short-lived WebKit references.
// Keep them out of saved journeys. Resolve labels again immediately before input.
export async function webControls(call) {
  const reply = JSON.parse(await call('describe-ui', '--agent', '--web'));
  const capture = reply.data?.capture ?? reply.capture ?? reply.data ?? reply;
  const items = [];
  function visit(value) {
    if (typeof value === 'string' && /^w\d+\|/.test(value)) {
      const [ref, actions, role, label, text] = value.split('|');
      items.push({ ref, actions, role, label, value: text, web: true });
    } else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  }
  visit(capture);
  return { items, snapshot: capture.snapshotID ?? reply.data?.snapshotID };
}
export async function observe(call, hybrid) {
  const raw = await call('describe-ui', '--minimal-keys');
  const items = rows(raw);
  const sparse = !items.some(
    (r) => !/^(AX)?(application|slider|scrollbar|scrollarea|webview)$/i.test(r.role),
  );
  const web = hybrid || sparse || /["'](?:AX)?Web(?:View|Area)["']/i.test(raw);
  let warning;
  if (web) {
    const controls = await webControls(call).catch(() => null);
    if (controls?.items.length) items.unshift(...controls.items);
    else
      warning =
        'No web controls exposed. If this is a web view, use tap and type, or open the dev URL as a separate web screen.';
  }
  return { items, web, warning };
}
async function webAction(call, s, retry = true) {
  const { items, snapshot } = await webControls(call);
  const matches = items.filter(
    (r) =>
      normalizeLabel(r.label) === normalizeLabel(s.text) &&
      (!s.role || s.role === r.role) &&
      (s.action !== 'fill' || r.actions.includes('typeText')),
  );
  if (!matches.length) return false;
  if (matches.length !== 1 || !snapshot)
    throw Error('Cannot uniquely identify this web control. Use tap coordinates.');
  const ref = ['--snapshot-id', snapshot, '--ref', matches[0].ref];
  if (s.action === 'fill') {
    if (s.clear) {
      await call('key-combo', '--modifiers', '227', '--key', '4', '--agent', ...ref);
      if (!s.value) await call('key', '42');
      else await call('type', s.value);
      return true;
    }
    try {
      await call('type', s.value, '--agent', '--focus', ...ref);
    } catch (e) {
      if (!e.keyboardMissing) throw e;
      if (!s.cursorFallback)
        throw Error(
          'Web field tapped but no keyboard appeared. Verify cursor focus, drop the failed fill, then type at the cursor. ' +
            e.message,
        );
      // Explicit opt-in for a hardware keyboard. Never retry an ambiguous type.
      const fresh = await webControls(call);
      const fields = fresh.items.filter(
        (r) => normalizeLabel(r.label) === normalizeLabel(s.text) && r.actions.includes('typeText'),
      );
      if (
        fields.length !== 1 ||
        fields[0].value !== matches[0].value ||
        fields[0].role !== matches[0].role
      )
        throw e;
      await call('type', s.value);
    }
  } else
    try {
      await call('tap', '--agent', ...ref);
    } catch (e) {
      if (!retry || !e.refused) throw e;
      await wait(250);
      if (!(await webAction(call, s, false))) throw e;
    }
  return true;
}
