import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '../lib/project.js';
import { plan } from '../lib/dev.js';
import { Lab } from '../lib/lab.js';

const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-26-5';
const phone = {
  name: 'iPhone 17 Pro',
  isAvailable: true,
  udid: 'other',
  state: 'Booted',
  deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro',
};
function inventory(devices, adb = '') {
  return async (file, args) => {
    if (file === 'adb' && args[0] === 'devices') return adb;
    if (file === 'xcrun' && args[1] === 'list')
      return JSON.stringify({
        runtimes: [{ identifier: runtime, version: '26.5', isAvailable: true }],
        devices: { [runtime]: devices },
      });
    throw Error('Unexpected write: ' + args.join(' '));
  };
}
const idle = { load: { average: 1, cores: 8 } };
test('a booted personal simulator blocks creation without receiving commands', async () => {
  await assert.rejects(
    boot('ios', inventory([phone]), undefined, idle),
    /already running.*iPhone 17 Pro.*26\.5/,
  );
});
test('reuse an already booted dedicated phone without claiming it even under load', async () => {
  let info;
  const id = await boot('ios', inventory([{ ...phone, name: 'Screenlab' }]), () => assert.fail(), {
    load: { average: 100, cores: 8 },
    onDevice: (d) => (info = d),
  });
  assert.equal(id, 'other');
  assert.equal(info.model, 'iPhone 17 Pro');
  assert.equal(info.os, 'iOS 26.5');
});
test('prevent overlap between platforms including an offline emulator', async () => {
  await assert.rejects(
    boot('ios', inventory([], 'emulator-5554\toffline'), undefined, idle),
    /already running.*emulator-5554/,
  );
  await assert.rejects(
    boot('android', inventory([phone]), undefined, { ...idle, host: 'darwin' }),
    /already running.*iPhone/,
  );
});
test('host load blocks even an explicitly requested additional boot', async () => {
  await assert.rejects(
    boot('ios', inventory([{ ...phone, state: 'Shutdown' }]), undefined, {
      'allow-multiple': true,
      load: { average: 500, cores: 10 },
    }),
    /load.*500/,
  );
});
test('dev and direct attachment require opt-in for multiple native devices', () => {
  assert.throws(() => plan(['ios', 'android', 'web'], {}), /allow-multiple/);
  assert.throws(
    () => new Lab({ native: ['ios:phone:org.example', 'android:emulator-5554:org.example'] }),
    /allow-multiple/,
  );
});
test('concurrent startup refuses the second caller and unlocks after failure', async (t) => {
  const { exclusiveBoot } = await import('../lib/ownership.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'screenlab-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(
    exclusiveBoot(async () => {
      await assert.rejects(
        exclusiveBoot(() => assert.fail(), root),
        /Another Screenlab boot/,
      );
      throw Error('boot failed');
    }, root),
    /boot failed/,
  );
  assert.equal(await exclusiveBoot(() => 1, root), 1);
});
test('a pre-existing Android emulator must be ready and is never restarted for a graphics change', async () => {
  let ready = '0';
  const run = async (file, args) => {
    assert.equal(file, 'adb');
    if (args[0] === 'devices') return 'emulator-5554\tdevice';
    if (args[2] === 'emu') return 'Screenlab\nOK';
    if (args.at(-1) === 'sys.boot_completed') return ready;
    if (args.at(-1) === 'ro.product.model') return 'Pixel 6';
    if (args.at(-1) === 'ro.build.version.release') return '15';
    assert.fail(args.join(' '));
  };
  const opts = { ...idle, host: 'linux' };
  await assert.rejects(boot('android', run, undefined, opts), /still starting/);
  ready = '1';
  let device;
  assert.equal(
    await boot('android', run, () => assert.fail(), { ...opts, onDevice: (d) => (device = d) }),
    'emulator-5554',
  );
  assert.equal(device.os, 'Android 15');
  await assert.rejects(
    boot('android', run, undefined, { ...opts, graphics: 'host' }),
    /already running/,
  );
});
test('project workspaces inherit device policy and leave shutdown to the shared owner', async () => {
  const { Workspaces } = await import('../lib/workspaces.js');
  const main = new Lab({ 'allow-multiple': true });
  const spaces = new Workspaces(main, () => ({}));
  const project = spaces.get('project');
  assert.equal(project.allowMultiple, true);
  assert.equal(project.owned, main.owned);
  project.browser = { close: () => assert.fail('shared browser') };
  await project.close();
  assert.equal(new Workspaces(new Lab(), () => ({})).get('other').allowMultiple, false);
});
