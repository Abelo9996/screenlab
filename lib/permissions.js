import { setTimeout as wait } from 'node:timers/promises';

const services = {
  microphone: 'RECORD_AUDIO',
  camera: 'CAMERA',
};
const expected = { grant: 'granted', deny: 'denied', reset: 'prompt' };
export function unavailable(reason) {
  throw Error('Not testable here: ' + reason);
}
function receipt(s, state) {
  if (expected[s.value] !== state) unavailable(s.text + ' requested ' + s.value + ', observed ' + state);
  return { name: s.text, requested: s.value, state, verified: true };
}

// Android reports granted=false both before asking and after a refusal.
// A fixed user denial is needed to suppress the next system prompt.
function androidState(row) {
  const match = row.match(/: granted=(true|false)\b/);
  if (!match) return 'unknown';
  const flags = row.match(/\bflags=\[([^\]]*)\]/)?.[1];
  if (flags && /\b(POLICY_FIXED|SYSTEM_FIXED|ONE_TIME)\b/.test(flags)) return 'unknown';
  if (match[1] === 'true') return 'granted';
  if (flags === undefined) return 'unknown';
  if (/\bUSER_FIXED\b/.test(flags)) return 'denied';
  if (/\bUSER_SET\b/.test(flags)) return 'may prompt again';
  return 'prompt';
}

export async function nativePermission(d, s) {
  if (d.id === 'ios') {
    if (s.text !== 'microphone')
      unavailable('this simulator does not expose a verifiable camera permission');
    try {
      await d.sim('privacy', d.device, s.value === 'deny' ? 'revoke' : s.value, s.text, d.app);
    } catch {
      unavailable('simctl could not apply the microphone permission');
    }
    // Retry an unavailable read once. Never reapply the change or ignore a conflicting answer.
    let state = await d.authorization().catch(() => 'unknown');
    if (state === 'unknown') {
      await wait(350);
      state = await d.authorization().catch(() => 'unknown');
    }
    const result = receipt(s, state);
    if (s.value === 'deny') {
      const error = Error(
        'Not testable here: the simulator reports denied but cannot confirm that an active recording stopped. Verify on a physical device.',
      );
      error.permission = { ...result, enforcement: 'not testable here' };
      throw error;
    }
    return result;
  }
  if (!/^emulator-\d+$/.test(d.device)) unavailable('permission changes require a test emulator');
  const permission = 'android.permission.' + services[s.text];
  try {
    const args = [d.app, permission];
    const flags = [...args, 'user-set', 'user-fixed'];
    if (s.value === 'grant') {
      await d.adb('pm', 'clear-permission-flags', ...flags);
      await d.adb('pm', 'grant', ...args);
    } else {
      await d.adb('pm', 'revoke', ...args);
      await d.adb(
        'pm',
        s.value === 'deny' ? 'set-permission-flags' : 'clear-permission-flags',
        ...flags,
      );
    }
    const dump = (await d.adb('dumpsys', 'package', d.app)).stdout;
    const rows = dump
      .split('\n')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(permission + ': granted='));
    if (rows.length !== 1) unavailable('ambiguous or absent Android runtime permission');
    return receipt(s, androidState(rows[0]));
  } catch (e) {
    if (e.message.startsWith('Not testable here:')) throw e;
    unavailable('Android permission request or verification failed. Check the debug app manifest.');
  }
}

export async function webPermission(d, s) {
  if (d.runtime !== 'chromium') unavailable('permission verification requires Chromium');
  const origin = new URL(d.page.url()).origin;
  if (!/^https?:\/\//.test(origin)) unavailable('permission needs an HTTP(S) origin');
  const session = await d.context.newCDPSession(d.page);
  try {
    const {
      targetInfo: { browserContextId },
    } = await session.send('Target.getTargetInfo');
    if (!browserContextId) unavailable('missing isolated browser context');
    await session.send('Browser.setPermission', {
      origin,
      browserContextId,
      permission: { name: s.text },
      setting: expected[s.value],
    });
    const state = await d.page.evaluate(
      async (name) => (await navigator.permissions.query({ name })).state,
      s.text,
    );
    if (new URL(d.page.url()).origin !== origin) unavailable('page navigated during permission change');
    return receipt(s, state);
  } catch (e) {
    if (e.message.startsWith('Not testable here:')) throw e;
    unavailable('browser permission could not be independently read back on this origin');
  } finally {
    await session.detach().catch(() => {});
  }
}
