import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { Lab, command } from '../lib/lab.js';
import { interact, observe } from '../lib/ios.js';
import { project, boot } from '../lib/project.js';
import { installLive } from '../lib/capacitor.js';
import { serve } from '../lib/server.js';
const cli = (...args) => promisify(execFile)(process.execPath, ['bin/screenlab.js', ...args]);
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'screenlab-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
function simulated(t) {
  const lab = new Lab({ native: ['ios-axe:fake:org.example.walk'], maxSteps: 120 });
  t.after(() => lab.close());
  const calls = [],
    device = lab.native[0];
  device.sim = async (op, ...args) => {
    calls.push([op, ...args]);
    if (op === 'io') {
      const png = Buffer.alloc(24);
      png.write('PNG', 1);
      png.writeUInt32BE(1206, 16);
      png.writeUInt32BE(2622, 20);
      await writeFile(args.at(-1), png);
    }
  };
  device.axe = async (...args) => {
    calls.push(args);
    if (args[0] === 'displays') return '402 × 874 pt';
    if (args[0] === 'describe-ui') return '[{"type":"Button","AXLabel":"Next"}]';
  };
  return { lab, calls, device };
}
test('cold launch retries observations, reports scale, caches display and skips tree on image refresh', async (t) => {
  const { lab, calls, device } = simulated(t);
  const original = device.axe;
  let cold = true,
    empty = true;
  device.axe = async (...a) => {
    if (cold && a[0] === 'describe-ui') {
      cold = false;
      throw Error('No translation object returned for simulator');
    }
    if (empty && a.includes('--minimal-keys')) {
      empty = false;
      return '[]';
    }
    return original(...a);
  };
  const state = await lab.run({ op: 'open', flow: {} });
  assert.equal(state.cards[0].scale, 3);
  assert.ok(state.cards[0].timings.treeMs >= 100);
  assert.equal(calls.filter((c) => c[0] === 'launch').length, 1);
  calls.length = 0;
  const fast = await lab.run({ op: 'refresh', target: 'ios', detail: 'image' });
  assert.ok(fast.cards[0].image && !fast.cards[0].tree);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['io'],
  );
  const text = await lab.run({ op: 'state', refresh: true, screen: 'ios', detail: 'tree' });
  assert.ok(!text.cards[0].image && text.cards[0].tree.includes('Next'));
  assert.ok(lab.state().cards[0].image);
});
test('refresh repairs failed first capture including exit status, never erases a failed action', async (t) => {
  const { lab, device, calls } = simulated(t);
  const read = device.read.bind(device);
  device.read = async () => {
    throw Error('capture offline');
  };
  await lab.run({ op: 'open', flow: {} });
  const { server } = await serve(lab, 0);
  t.after(() => server.close());
  const dir = await temporary(t);
  const send = (op) =>
    cli('send', JSON.stringify({ op }), '--port', String(server.address().port), '--out', dir);
  await assert.rejects(send('state'), (e) => e.code === 1 && e.stderr.includes('ios: capture offline'));
  device.read = read;
  const recovered = JSON.parse((await send('refresh')).stdout);
  assert.ok(recovered.cards[0].file && recovered.history[0].events[0].recovered);
  assert.equal(calls.filter((c) => c[0] === 'launch').length, 1);
  device.act = async () => {
    throw Error('input failed');
  };
  await lab.run({ op: 'act', step: { action: 'tap', target: 'ios', x: 1, y: 1 } });
  assert.equal((await lab.run({ op: 'refresh' })).cards[0].error, 'input failed');
});
test('sparse native tree surfaces WebKit controls, deduplicates sliders and re-resolves labels', async () => {
  const slider = { type: 'Slider', AXLabel: 'Vertical scroll bar' };
  const calls = [];
  const bridge = async (...args) => {
    calls.push(args);
    if (args.includes('--minimal-keys')) return JSON.stringify([slider, slider]);
    if (args.includes('--web'))
      return JSON.stringify({
        data: { capture: { snapshotID: 'fresh', targets: ['w2|typeText|text-field|Name|'] } },
      });
  };
  const { items } = await observe(bridge);
  assert.equal(items.length, 2);
  assert.equal(items[0].label, 'Name');
  await interact(bridge, { action: 'fill', text: 'Name', value: 'Ada' }, true);
  assert.deepEqual(calls.at(-1), [
    'type',
    'Ada',
    '--agent',
    '--focus',
    '--snapshot-id',
    'fresh',
    '--ref',
    'w2',
  ]);
  assert.match((await observe(async () => JSON.stringify([slider]))).warning, /tap and type/);
});
test('tap, cursor entry, gesture and navigation survive replay', async (t) => {
  const { lab, calls } = simulated(t);
  const steps = [
    { action: 'tap', x: 1, y: 2 },
    { action: 'type', value: 'Ada' },
    { action: 'swipe', x: 90, y: 400, endX: 90, endY: 100, ms: 300 },
    { action: 'drag', x: 10, y: 20, endX: 40, endY: 50 },
    { action: 'key', value: 'return' },
    { action: 'scroll', x: 40, y: 300, distance: 80, value: 'down' },
    { action: 'back' },
    { action: 'home' },
    { action: 'wait', value: 'stable' },
  ].map((s) => ({ ...s, target: 'ios' }));
  await lab.run({ op: 'open', flow: { steps } });
  const state = await lab.run({ op: 'replay' });
  assert.deepEqual(state.flow.steps, steps);
  assert.ifError(state.cards[0].error);
  assert.equal(calls.filter((c) => c[0] === 'type').length, 2);
  assert.equal(calls.filter((c) => c[0] === 'swipe' && c.includes('220')).length, 2);
  assert.throws(() => command.parse({ op: 'act', step: { action: 'swipe' } }));
});
test('Capacitor config is read statically and live reload modifies only an isolated copy', async (t) => {
  const dir = await temporary(t);
  await writeFile(
    join(dir, 'capacitor.config.ts'),
    "const config = { appId: 'org.example.walk' }; throw Error()",
  );
  assert.equal(project(dir).ios, 'org.example.walk');
  assert.equal(project(dir).framework, 'Capacitor');
  const config = 'capacitor.config.json';
  await writeFile(join(dir, config), '{"server":{"hostname":"localhost"}}');
  let copy;
  await installLive(dir, 'http://localhost:5173', async (path) => {
    copy = path;
    assert.deepEqual(JSON.parse(await readFile(join(path, config))).server, {
      hostname: 'localhost',
      url: 'http://localhost:5173/',
    });
  });
  await assert.rejects(readFile(join(copy, config)));
  assert.equal(JSON.parse(await readFile(join(dir, config))).server.url, undefined);
  await assert.rejects(
    installLive(dir, 'https://example.com', () => {}),
    /loopback/,
  );
});
test('pre-existing simulator is never claimed for shutdown', async () => {
  const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-26-5';
  const list = {
    runtimes: [{ identifier: runtime, isAvailable: true }],
    devices: {
      [runtime]: [{ name: 'Screenlab', udid: 'existing', isAvailable: true, state: 'Booted' }],
    },
  };
  assert.equal(
    await boot(
      'ios',
      async () => JSON.stringify(list),
      () => assert.fail(),
    ),
    'existing',
  );
});
test('CLI help, readable errors, version and stop', async (t) => {
  assert.match((await cli('send', '--help')).stdout, /swipe/);
  assert.match((await cli('dev', '--help')).stdout, /--live-url/);
  assert.match((await cli('--version')).stdout, /^\d+\./);
  await assert.rejects(cli('send', '{"op":"bogus"}'), (e) => /^Choose op: [^\n]+\n$/.test(e.stderr));
  const child = spawn(process.execPath, ['bin/screenlab.js', 'ui', '--headless', '--port', '45936']);
  t.after(() => child.kill());
  const exit = once(child, 'exit');
  await Promise.race([
    once(child.stdout, 'data'),
    exit.then(() => {
      throw Error('start failed');
    }),
  ]);
  await cli('stop', '--port', '45936');
  assert.equal((await exit)[0], 0);
});

test('raised step limit works for imported and interactive journeys', async (t) => {
  const { lab, device } = simulated(t);
  const steps = Array.from({ length: 61 }, () => ({ action: 'wait', ms: 1, target: 'ios' }));
  device.act = async () => {};
  device.read = async () => ({ id: 'ios', image: 'frame' });
  await lab.run({ op: 'open', flow: { steps } });
  assert.equal(lab.flow.steps.length, 61);
  lab.maxSteps = 61;
  await assert.rejects(lab.run({ op: 'act', step: steps[0] }), /max-steps/);
  await assert.rejects(lab.run({ op: 'open', flow: { steps: [...steps, steps[0]] } }), /max-steps/);
});
test('Android cursor, key, swipe and scroll stay scoped to the chosen driver', async () => {
  const { Native } = await import('../lib/native.js');
  const commands = [];
  const d = new Native('android:emulator-5554:org.example.walk', async (args) => commands.push(args));
  d.adb = async (...args) => commands.push(args);
  await d.act({ action: 'type', value: 'Ada' });
  assert.ok(commands[0].includes('emulator-5554'));
  await d.act({ action: 'key', value: 'delete' });
  await d.act({ action: 'scroll', value: 'down', x: 70, y: 230, distance: 100 });
  assert.deepEqual(commands.slice(1), [
    ['input', 'keyevent', '67'],
    ['input', 'swipe', '70', '230', '70', '130', '350'],
  ]);
});

test('WebKit tap retries only an explicit refusal with zero input and a new snapshot', async () => {
  const { runBridge } = await import('../lib/ios.js');
  for (const [count, expected] of [
    [0, 2],
    [1, 1],
    [undefined, 1],
  ]) {
    const snapshots = [];
    let n = 0;
    const call = async (...args) => {
      if (args[0] === 'describe-ui')
        return JSON.stringify({
          data: { capture: { snapshotID: 's' + ++n, targets: ['w1|tap|button|Join|'] } },
        });
      snapshots.push(args[args.indexOf('--snapshot-id') + 1]);
      if (snapshots.length === 1)
        return runBridge(async () => {
          throw Object.assign(Error('failed'), {
            stdout: JSON.stringify({
              error: { code: 'screenChanged', message: 'New screen' },
              data: { receipt: { enqueuedEventCount: count } },
            }),
          });
        }, args);
    };
    const action = interact(call, { action: 'click', text: 'Join' }, true);
    if (expected === 2) await action;
    else await assert.rejects(action, /screenChanged/);
    assert.deepEqual(snapshots, expected === 2 ? ['s1', 's2'] : ['s1']);
  }
});
test('image actions settle before capture and request a fresh tree on demand', async (t) => {
  const { lab, calls } = simulated(t);
  await lab.run({ op: 'open', flow: {} });
  calls.length = 0;
  const state = await lab.run({
    op: 'act',
    detail: 'image',
    step: { action: 'tap', x: 9, y: 10, target: 'ios' },
  });
  assert.ok(state.cards[0].image);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['tap', 'io', 'io', 'list', 'ui', 'ui', 'spawn'],
  );
  const text = await lab.run({ op: 'state', detail: 'tree', screen: 'ios' });
  assert.match(text.cards[0].tree, /Next/);
  assert.equal(calls.filter((c) => c[0] === 'tap').length, 1);
});

test('dashboard retries a blank device then maps a drag to one swipe in logical points', async (t) => {
  const { launch } = await import('../lib/web.js');
  const { lab, device } = simulated(t);
  const image = await readFile('docs/frames/before-ios.png', 'base64');
  let missing = true;
  device.read = async () => {
    if (missing) throw Error('still opening');
    return {
      id: 'ios',
      axe: true,
      scale: 3,
      width: 402,
      height: 874,
      timings: { totalMs: 50 },
      image,
      title: 'Settings',
    };
  };
  await lab.run({ op: 'open', flow: {} });
  const { server, url } = await serve(lab, 0);
  const browser = await launch('chromium');
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.goto(url);
  missing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForSelector('.card:not(.booting) canvas[data-frames]');
  await page.waitForTimeout(700);
  const frame = page.locator('.card canvas');
  const { x, y, width, height } = await frame.boundingBox();
  await page.mouse.move(x + width / 2, y + height * 0.75);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height * 0.25);
  await page.mouse.up();
  await page.click('#toolsButton');
  await page.waitForSelector('.steps li:text("Swipe")');
  assert.equal(lab.flow.steps.length, 1);
  const swipe = lab.flow.steps[0];
  assert.equal(swipe.target, 'ios');
  assert.ok(
    Math.abs(swipe.x - 201) < 4 && Math.abs(swipe.y - 655) < 4 && Math.abs(swipe.endY - 218) < 4,
  );
  await page.setViewportSize({ width: 375, height: 800 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
});

test('a visible iOS label alone cannot satisfy a field value expectation', async () => {
  let reads = 0;
  const bridge = async () =>
    JSON.stringify([{ type: 'TextField', AXLabel: 'Name', AXValue: ++reads === 1 ? '' : 'Ada' }]);
  await interact(bridge, { action: 'expect', text: 'Name', value: 'Ada' });
  assert.equal(reads, 2);
});

test('expect returns the exact matched WebKit tree and the next refresh reads again', async (t) => {
  const { lab, device } = simulated(t);
  let snapshot = 0;
  device.axe = async (...args) => {
    if (args[0] === 'displays') return '402 × 874 pt';
    if (args.includes('--web'))
      return JSON.stringify({
        data: { capture: { targets: ['w1|tap|button|Continue|' + ++snapshot] } },
      });
    return '[]';
  };
  await lab.run({ op: 'open', flow: {} });
  const state = await lab.run({
    op: 'act',
    step: { action: 'expect', target: 'ios', text: 'Continue' },
  });
  assert.equal(snapshot, 2);
  assert.match(state.cards[0].tree, /"value":"2"/);
  const next = await lab.run({ op: 'refresh', target: 'ios' });
  assert.match(next.cards[0].tree, /"value":"3"/);
});

test('an unreadable AXe frame falls back to simctl without repeating input', async (t) => {
  const { lab, device, calls } = simulated(t);
  device.axe.reader = {
    async screenshot(file) {
      await writeFile(file, 'invalid');
      return true;
    },
    close() {},
  };
  const state = await lab.run({ op: 'open', flow: {} });
  assert.equal(state.cards[0].captureSource, 'simctl');
  assert.ok(state.cards[0].image);
  assert.equal(calls.filter((c) => c[0] === 'launch').length, 1);
});

test('replace only a confirmed zero-event iOS refusal at the reviewed revision without relaunch', async (t) => {
  for (const refused of [true, false]) {
    const { lab, device, calls } = simulated(t);
    await lab.run({ op: 'open', flow: {} });
    const input = device.act.bind(device);
    device.act = async (step) => {
      if (step.action === 'click') throw Object.assign(Error('AXe targetCovered'), { refused });
      return input(step);
    };
    const click = { action: 'click', text: 'Join', target: 'ios' };
    const state = await lab.run({ op: 'act', step: click });
    assert.equal(!!state.history.at(-1).events[0].refused, refused);
    const tap = { action: 'tap', target: 'ios', x: 110, y: 220 };
    const replace = (step = tap, revision = lab.revision) =>
      lab.run({ op: 'act', step, replaceRefused: revision });
    await assert.rejects(replace(tap, state.revision - 1), /current revision/);
    await assert.rejects(replace({ ...tap, x: 402 }), /inside the screen/);
    await assert.rejects(replace(click), /inside the screen/);
    assert.deepEqual(lab.flow.steps, [click]);
    assert.equal(calls.filter((c) => c[0] === 'tap').length, 0);
    if (!refused) {
      await assert.rejects(replace(), /zero events/);
      continue;
    }
    await lab.run({ op: 'refresh', detail: 'image' });
    const fixed = await replace();
    assert.ifError(fixed.cards[0].error);
    assert.deepEqual(fixed.history.at(-1).replacedRefusal, { step: click, error: 'AXe targetCovered' });
    assert.deepEqual(fixed.flow.steps, [tap]);
    await assert.rejects(replace(), /zero events/);
    assert.equal(calls.filter((c) => c[0] === 'tap').length, 1);
    assert.equal(calls.filter((c) => c[0] === 'launch').length, 1);
    const replay = await lab.run({ op: 'replay' });
    assert.ifError(replay.cards[0].error);
    assert.equal(calls.filter((c) => c[0] === 'tap').length, 2);
  }
});

test('iOS reads a fresh tree after a system action and preserves the receipt separately', async (t) => {
  const { lab, device, calls } = simulated(t);
  device.authorization = async () => 'granted';
  device.copy = async () => {};
  const steps = [
    { action: 'dialog', text: 'Next' },
    { action: 'file', text: 'Next' },
    { action: 'pick', text: 'Next' },
    { action: 'date', text: 'Next', value: '2026-12-24' },
    { action: 'type', paste: true, value: '東京' },
    { action: 'permission', text: 'microphone', value: 'grant' },
  ];
  await lab.run({ op: 'open', flow: {} });
  for (const step of steps) {
    const before = calls.filter((c) => c[0] === 'describe-ui').length;
    const result = await lab.run({ op: 'act', step: { ...step, target: 'ios' } });
    const [card] = result.cards;
    const [event] = result.operation.events;
    assert.ifError(card.error);
    assert.match(card.tree, /Next/);
    assert.ok(calls.filter((c) => c[0] === 'describe-ui').length > before);
    if (step.action === 'permission') assert.equal(event.permission.state, 'granted');
    else assert.ok(event.inputMethod);
    if (['dialog', 'file', 'pick'].includes(step.action)) {
      assert.equal(event.changed, false);
      assert.match(event.changeWarning, /No visible change/);
    }
  }
  assert.equal(calls.filter((c) => c[0] === 'tap').length, 4);
});
