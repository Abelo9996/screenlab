import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Lab } from '../lib/lab.js';
import { serve } from '../lib/server.js';
import { boot, project, serverURL, simulatorPair } from '../lib/project.js';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('project discovery uses metadata without running scripts and prefers dedicated simulators', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'screenlab-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '*' } }),
  );
  assert.deepEqual(project(root).web, ['npm', 'run', 'dev']);
  assert.equal(serverURL('Local: http://localhost:5173/\n'), 'http://localhost:5173/');
  assert.equal(serverURL('https://example.com'), undefined);
  const identifier = 'com.apple.CoreSimulator.SimRuntime.iOS-26-1';
  const list = {
    runtimes: [{ identifier, isAvailable: true, version: '26.1' }],
    devices: {
      [identifier]: [
        {
          name: 'iPhone',
          isAvailable: true,
          deviceTypeIdentifier: 'new-phone',
          udid: 'other',
          state: 'Booted',
        },
      ],
    },
  };
  assert.equal(simulatorPair(list).type, 'new-phone');
  const calls = [];
  assert.equal(
    await boot(
      'ios',
      async (file, args) => {
        calls.push(args);
        return args[1] === 'list' ? JSON.stringify(list) : 'created';
      },
      undefined,
      { 'allow-multiple': true, load: { average: 1, cores: 8 } },
    ),
    'created',
  );
  assert.ok(calls.some((args) => args[1] === 'bootstatus' && args[2] === 'created'));
});
test('stream, rotate, simulate connectivity and compare saved frames after reopening', async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Welcome</title><h1>First page</h1>');
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  const lab = new Lab();
  const { server, url } = await serve(lab, 0);
  t.after(async () => {
    await lab.close();
    server.close();
    site.close();
  });
  await lab.run({
    op: 'open',
    flow: {
      url: 'http://127.0.0.1:' + site.address().port,
      screens: [{ id: 'phone', width: 375, height: 760 }],
    },
  });
  const page = await lab.browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(url);
  const frames = () => page.locator('.card canvas').getAttribute('data-frames').then(Number);
  await page.waitForSelector('.card:not(.booting) canvas[data-frames]');
  const seen = await frames();
  await lab.sessions[0].page.evaluate(() => {
    document.body.style.background = 'green';
  });
  await page.waitForFunction((n) => Number(document.querySelector('.card canvas').dataset.frames) > n, seen);
  // The agent's input is drawn on the screen while it happens.
  const acting = lab.run({ op: 'act', step: { action: 'click', text: 'First page' } });
  await page.locator('.caption.on', { hasText: 'Tapping "First page"' }).waitFor();
  await acting;
  await page.click('#toolsButton');
  await page.click('[data-tab=saved]');
  await page.click('#saveNow');
  await page.waitForSelector('.version');
  await page.click('.card .head h3');
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('button', { name: 'Rotate' }).click();
  await page.waitForSelector('.card .sub:text("760 × 375")');
  // A reload reconnects by itself and still has the current picture and saved versions.
  await page.reload();
  await page.waitForSelector('.card:not(.booting) canvas[data-frames]');
  await page.click('#toolsButton');
  await page.click('[data-tab=saved]');
  await page.click('.version');
  await page.waitForSelector('#compare img');
  assert.equal(await page.locator('#compare img').count(), 2);
  const simulate = (value) =>
    lab.run({ op: 'act', step: { action: 'simulate', value, target: 'phone' } });
  for (const value of ['dark', 'slow-3g', 'offline', 'online']) {
    const result = await simulate(value);
    assert.ifError(result.cards[0].error);
    assert.equal(await lab.sessions[0].page.evaluate(() => navigator.onLine), value !== 'offline');
  }
  assert.equal(
    await lab.sessions[0].page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches),
    true,
  );
  assert.deepEqual(errors, []);
});

import { agentCommand } from '../lib/agent.js';
import { buildApp } from '../lib/build.js';
import { installed } from '../lib/project.js';
import { rows } from '../lib/ios.js';
test('agent handoff points both CLIs to the current workspace and keeps editing opt-in', () => {
  for (const client of ['claude', 'codex']) {
    const args = agentCommand(client, false, 4751);
    assert.equal(args[0], client);
    assert.match(args.join(' '), /4751/);
    assert.doesNotMatch(args.join(' '), /--start|bypass|skip-permissions/);
    assert.match(args.at(-1), /Leave files unchanged/);
    assert.match(agentCommand(client, true, 4751).at(-1), /small source edit/);
  }
  assert.throws(() => agentCommand('unsupported', false, 4751));
});
test('only selected emulators can supply app suggestions', async () => {
  const inventory = {
    ios: { devices: [{ id: 'sim-1', connected: true }] },
    android: {
      devices: [
        { id: 'emulator-5554', connected: true },
        { id: 'physical', connected: true },
      ],
    },
  };
  const run = async (file) =>
    file === 'xcrun' ? 'CFBundleIdentifier = "org.example.demo";' : 'package:org.example.demo\n';
  assert.deepEqual(await installed('ios', 'sim-1', inventory, run), ['org.example.demo']);
  assert.deepEqual(await installed('android', 'emulator-5554', inventory, run), ['org.example.demo']);
  await assert.rejects(installed('android', 'physical', inventory, run));
  await assert.rejects(installed('ios', 'unknown', inventory, run));
  assert.equal(rows(JSON.stringify([{ children: [{ AXLabel: 'General' }] }]))[0].label, 'General');
});
test('Flutter uses a debug APK and unsupported builds require external installation', async () => {
  const jobs = [];
  const run = async (...args) => jobs.push(args);
  assert.match(await buildApp('android', 'Flutter', 'id', null, run), /app-debug.apk$/);
  assert.deepEqual(jobs, [['flutter', ['build', 'apk', '--debug']]]);
  assert.equal(await buildApp('ios', 'Android', 'id', null, run), undefined);
});

import { Native } from '../lib/native.js';
test('Android display settings are limited to the selected emulator', async () => {
  const d = new Native('android:emulator-5554:com.android.settings');
  const calls = [];
  d.adb = async (...args) => calls.push(args);
  await d.act({ action: 'simulate', value: 'dark' });
  assert.deepEqual(calls, [['cmd', 'uimode', 'night', 'yes']]);
  const phone = new Native('android:another:com.example.app');
  await assert.rejects(phone.act({ action: 'simulate', value: 'dark' }), /Unsupported native action/);
});

import { runBridge } from '../lib/ios.js';
test('retry a stalled simulator read without repeating any input', async () => {
  let calls = 0;
  const run = async () => {
    if (++calls === 1) throw Object.assign(Error('stalled'), { killed: true });
    return { stdout: 'ok' };
  };
  assert.equal(await runBridge(run, ['describe-ui']), 'ok');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(runBridge(run, ['tap']), /timed out/);
  assert.equal(calls, 1);
});

test('detect Xcode projects and use the project basename for the default scheme', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'screenlab-xcode-'));
  const prior = process.cwd();
  try {
    for (const extension of ['xcodeproj', 'xcworkspace']) {
      const name = 'Sample App.' + extension;
      await writeFile(join(root, name), '');
      assert.equal(project(root).framework, 'Xcode');
      process.chdir(root);
      const stop = Error('test stops before build');
      await assert.rejects(
        buildApp('ios', 'Xcode', 'test-sim', undefined, async (file, args) => {
          assert.equal(file, 'xcodebuild');
          assert.equal(args[args.indexOf('-scheme') + 1], 'Sample App');
          assert.ok(args.includes(name));
          throw stop;
        }),
        stop,
      );
    }
  } finally {
    process.chdir(prior);
    await rm(root, { recursive: true, force: true });
  }
});
