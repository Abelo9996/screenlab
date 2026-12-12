import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, installSteps, sdkCandidates, setupAndroid } from '../lib/android.js';

const mac = { platform: 'darwin', home: '/Users/t', env: {}, macJavaHome: () => undefined };
const fs = (paths) => (p) => paths.some((x) => x === p || x.startsWith(p + '/'));

test('doctor looks in standard SDK locations, not only PATH', () => {
  assert.deepEqual(sdkCandidates({}, 'darwin', '/Users/t'), [
    '/Users/t/Library/Android/sdk',
    '/opt/homebrew/share/android-commandlinetools',
    '/usr/local/share/android-commandlinetools',
  ]);
  const found = locate({
    ...mac,
    exists: fs([
      '/Users/t/Library/Android/sdk/platform-tools/adb',
      '/Users/t/Library/Android/sdk/emulator/emulator',
      '/Users/t/Library/Android/sdk/cmdline-tools/latest/bin/sdkmanager',
      '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java',
    ]),
  });
  assert.equal(found.sdk, '/Users/t/Library/Android/sdk');
  assert.equal(found.adb, '/Users/t/Library/Android/sdk/platform-tools/adb');
  assert.equal(found.jdk, '/Applications/Android Studio.app/Contents/jbr/Contents/Home');
  assert.deepEqual(installSteps(found, 'darwin', 'arm64'), []);
});

test('nothing installed yields exact ordered install steps', () => {
  const found = locate({ ...mac, exists: () => false });
  const steps = installSteps(found, 'darwin', 'arm64');
  assert.match(steps[0], /^brew install openjdk@21/);
  assert.equal(steps[1], 'brew install --cask android-commandlinetools');
  assert.match(steps[3], /"platform-tools" "emulator" "system-images;android-35;google_apis;arm64-v8a"/);
  assert.equal(steps.at(-1), 'screenlab boot android');
});

test('Homebrew command-line tools without platform-tools point the SDK at the cask root', () => {
  const root = '/opt/homebrew/share/android-commandlinetools';
  const found = locate({
    ...mac,
    exists: fs([root + '/cmdline-tools/latest/bin/sdkmanager']),
    macJavaHome: () => '/jdk',
  });
  assert.equal(found.sdk, root);
  assert.equal(found.jdk, '/jdk');
  const steps = installSteps(found, 'darwin', 'arm64');
  assert.ok(steps[0].startsWith('yes | "' + root + '/cmdline-tools/latest/bin/sdkmanager"'));
});

test('setup android runs the steps in order, then boots', async () => {
  const saved = { home: process.env.ANDROID_HOME, java: process.env.JAVA_HOME };
  const ran = [];
  let calls = 0;
  const report = () => {
    calls++;
    const done = calls > 3;
    const found = done ? { sdk: '/s', adb: '/s/adb', emulator: '/s/emu', jdk: '/j' } : {};
    return { found, steps: done ? [] : ['brew a', 'brew b', 'export ANDROID_HOME="/s"', 'screenlab boot android'] };
  };
  const id = await setupAndroid({
    exec: async (s) => ran.push(s),
    boot: async () => 'emulator-5554',
    log: () => {},
    report,
  });
  assert.deepEqual(ran, ['brew a', 'brew b']);
  assert.equal(process.env.ANDROID_HOME, '/s');
  assert.equal(id, 'emulator-5554');
  for (const [k, v] of [['ANDROID_HOME', saved.home], ['JAVA_HOME', saved.java]])
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
});
