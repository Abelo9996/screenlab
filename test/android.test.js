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

test('a JDK newer than Gradle supports is reported, not used', async () => {
  const { javaVersion } = await import('../lib/android.js');
  assert.equal(javaVersion('/j', () => 'JAVA_VERSION="27"\n'), 27);
  assert.equal(javaVersion('/j', () => 'JAVA_VERSION="1.8.0_402"'), 8);
  const sdk = '/Users/t/Library/Android/sdk';
  const tools = [sdk + '/platform-tools/adb', sdk + '/emulator/emulator', '/jdk27/bin/java'];
  const versions = { '/jdk27': 27, '/jdk21': 21 };
  const only27 = locate({ ...mac, env: { JAVA_HOME: '/jdk27' }, exists: fs(tools), version: (h) => versions[h] });
  assert.equal(only27.jdk, undefined);
  assert.match(only27.unsupportedJdk, /Java 27/);
  const steps = installSteps(only27, 'darwin', 'arm64');
  assert.equal(steps.length, 1);
  assert.match(steps[0], /openjdk@21/);
  const both = locate({
    ...mac,
    env: { JAVA_HOME: '/jdk27' },
    exists: fs([...tools, '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java']),
    version: (h) => versions[h] ?? 21,
  });
  assert.equal(both.jdk, '/Applications/Android Studio.app/Contents/jbr/Contents/Home');
});

test('Android fill falls back to a unique placeholder when the label misses', async () => {
  const { Native } = await import('../lib/native.js');
  const calls = [];
  const snapshot = {
    nodes: [
      { ref: 'e3', kind: 'text-field', placeholder: 'Name' },
      { ref: 'e4', kind: 'button', label: 'Join' },
    ],
  };
  const native = new Native('android:emulator-5554:org.example.walk', async (args) => {
    calls.push(args.slice(0, 3));
    if (args[1] === 'label="Name"') throw Error('Selector did not match: label="Name"');
    if (args[0] === 'snapshot') return JSON.stringify(snapshot);
    return '';
  });
  await native.act({ action: 'fill', text: 'Name', value: 'Ada' });
  assert.deepEqual(calls.at(-1), ['fill', '@e3', 'Ada']);
  await native.act({ action: 'click', text: 'Join' });
  assert.deepEqual(calls.at(-1), ['press', 'label="Join"', '--settle']);
  snapshot.nodes.push({ ref: 'e9', placeholder: 'name' });
  await assert.rejects(native.act({ action: 'fill', text: 'Name', value: 'Ada' }), /did not match/);
});

test('Android wait stable returns once two frames match and fails on endless motion', async () => {
  const { Native } = await import('../lib/native.js');
  const native = new Native('android:emulator-5554:org.example.walk', async () => '');
  const frames = ['a', 'b', 'c', 'c'].map((x) => Buffer.from(x));
  await native.untilStable(async () => frames.shift(), 2000, 1);
  let n = 0;
  await assert.rejects(native.untilStable(async () => Buffer.from(String(n++)), 50, 5), /stabilize/);
});

test('Android live overlay points a debug build at the dev server without touching the project', async () => {
  const { liveOverlay } = await import('../lib/android.js');
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'walk-'));
  const assets = join(root, 'app', 'src', 'main', 'assets');
  await mkdir(assets, { recursive: true });
  const original = JSON.stringify({ appId: 'org.example.walk', webDir: 'www' });
  await writeFile(join(assets, 'capacitor.config.json'), original);
  const overlay = await liveOverlay('http://127.0.0.1:5199', root);
  try {
    assert.equal(overlay.port, '5199');
    assert.deepEqual(overlay.args, ['--init-script', join(overlay.dir, 'live.gradle')]);
    const config = JSON.parse(await readFile(join(overlay.dir, 'assets', 'capacitor.config.json'), 'utf8'));
    assert.deepEqual(config.server, { url: 'http://127.0.0.1:5199/', cleartext: true });
    assert.match(await readFile(join(overlay.dir, 'AndroidManifest.xml'), 'utf8'), /usesCleartextTraffic="true"/);
    assert.match(await readFile(join(overlay.dir, 'live.gradle'), 'utf8'), /sourceSets\.debug\.manifest\.srcFile/);
    assert.equal(await readFile(join(assets, 'capacitor.config.json'), 'utf8'), original);
    await assert.rejects(liveOverlay('http://192.168.1.5:5199', root), /loopback/);
    await assert.rejects(liveOverlay('http://127.0.0.1:5199', join(root, 'missing')), /cap sync android/);
  } finally {
    await rm(overlay.dir, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});
