import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, describe } from '../lib/devices.js';

test('discovery lists iOS simulators and ADB transports without launching apps', async () => {
  const calls = [];
  const report = await discover({
    platform: 'darwin',
    env: {},
    run: async (file, args) => {
      calls.push([file, ...args]);
      if (file === 'xcrun')
        return JSON.stringify({
          devices: {
            'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [
              { name: 'Phone', state: 'Booted', udid: 'boot-1' },
              { name: 'Tablet', state: 'Shutdown', udid: 'off-2' },
            ],
            'com.apple.CoreSimulator.SimRuntime.tvOS-26-5': [{ state: 'Booted', udid: 'tv-1' }],
          },
        });
      return 'List of devices attached\r\nemulator-5554\tdevice\r\nlocalhost:5555\toffline\r\nexample\tunauthorized\r\n';
    },
  });
  assert.deepEqual(calls, [
    ['xcrun', 'simctl', 'list', 'devices', 'available', '--json'],
    ['adb', 'devices'],
  ]);
  assert.deepEqual(
    report.ios.devices.map((d) => d.connected),
    [true, false],
  );
  assert.deepEqual(
    report.android.devices.map((d) => d.connected),
    [true, false, false],
  );
  const text = describe(report);
  assert.match(text, /--native ios:boot-1:BUNDLE_ID/);
  assert.match(text, /--native android:emulator-5554:PACKAGE_NAME/);
  assert.equal(text.match(/--native/g).length, 2);
});
test('missing SDKs give actionable guidance without claiming success', async () => {
  const report = await discover({
    platform: 'linux',
    env: {},
    run: async () => {
      throw Object.assign(Error(), { code: 'ENOENT' });
    },
  });
  assert.match(report.ios.hint, /macOS/);
  assert.match(report.android.hint, /Platform-Tools/);
  assert.doesNotMatch(describe(report), /--native/);
});
