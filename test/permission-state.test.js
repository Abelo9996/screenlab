import test from 'node:test';
import assert from 'node:assert/strict';
import { Native } from '../lib/native.js';

const record = 'android.permission.RECORD_AUDIO';
const request = (d, value) =>
  d.act({ action: 'permission', target: 'android', text: 'microphone', value });
function probe(row) {
  const d = new Native('android:emulator-5554:org.example.probe');
  const calls = [];
  d.adb = async (...args) => {
    calls.push(args);
    return { stdout: args[0] === 'dumpsys' ? row : '' };
  };
  return { d, calls };
}
test('the same revocation readback cannot verify both deny and prompt', async () => {
  const { d } = probe(record + ': granted=false, flags=[ ]');
  assert.equal((await request(d, 'reset')).state, 'prompt');
  await assert.rejects(request(d, 'deny'), /observed prompt/);
});
test('a denial that still allows asking again is not verified as a blocked prompt', async () => {
  for (const flags of ['USER_SET', 'POLICY_FIXED', 'SYSTEM_FIXED', 'USER_FIXED|POLICY_FIXED']) {
    const { d } = probe(record + ': granted=false, flags=[ ' + flags + ' ]');
    await assert.rejects(request(d, 'deny'), /not testable here/i);
    await assert.rejects(request(d, 'reset'), /not testable here/i);
  }
  const { d } = probe(record + ': granted=false');
  await assert.rejects(request(d, 'deny'), /not testable here/i);
});
test('deny sets a user-fixed refusal and grant or reset clears it for the same package only', async () => {
  const { d, calls } = probe(record + ': granted=false, flags=[ USER_SET|USER_FIXED ]');
  assert.equal((await request(d, 'deny')).state, 'denied');
  const args = [d.app, record, 'user-set', 'user-fixed'];
  assert.deepEqual(
    calls.find((c) => c[1] === 'set-permission-flags'),
    ['pm', 'set-permission-flags', ...args],
  );
  for (const value of ['reset', 'grant']) {
    const { d, calls } = probe(record + ': granted=' + (value === 'grant') + ', flags=[ ]');
    assert.ok((await request(d, value)).verified);
    assert.deepEqual(
      calls.find((c) => c[1] === 'clear-permission-flags'),
      ['pm', 'clear-permission-flags', ...args],
    );
  }
});

test('cold iOS permission readback retries observation without repeating the change', async () => {
  const d = new Native('ios-axe:phone:org.example.probe');
  const commands = [];
  d.sim = async (...args) => commands.push(args);
  let reads = 0;
  d.authorization = async () => {
    if (++reads === 1) throw Error('database is locked');
    return 'granted';
  };
  const result = await d.act({ action: 'permission', target: 'ios', text: 'microphone', value: 'grant' });
  assert.equal(result.state, 'granted');
  assert.equal(reads, 2);
  assert.deepEqual(commands, [['privacy', 'phone', 'grant', 'microphone', d.app]]);
});
