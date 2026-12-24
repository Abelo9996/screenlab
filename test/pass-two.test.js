import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../lib/lab.js';
import { Native } from '../lib/native.js';
import { interact, runBridge } from '../lib/ios.js';

function workspace() {
  const lab = new Lab(),
    calls = [];
  lab.flow = { steps: [] };
  lab.sessions = ['phone', 'ios', 'tablet'].map((id) => ({
    id,
    axe: id === 'ios',
    async act(s) {
      calls.push([id, s.action]);
      if (id === 'ios' && s.text === 'Next' && !this.ok)
        throw Object.assign(Error('targetMissing'), { refused: true });
    },
    async read() {
      return { id, axe: id === 'ios', image: 'png', width: 400, height: 800 };
    },
  }));
  lab.history = [{ action: 'open', events: lab.sessions.map(({ id }) => ({ id })) }];
  return { lab, calls };
}
const click = { op: 'act', step: { action: 'click', text: 'Next' } };
for (const mode of ['retry', 'drop', 'replace'])
  test(
    mode + ' a shared failure after skipped actions without repeating successful screens',
    async () => {
      const { lab, calls } = workspace();
      await lab.run(click);
      const state = await lab.run({ op: 'act', step: { action: 'click', text: 'Later' } });
      const req =
        mode === 'replace'
          ? {
              op: 'act',
              step: { action: 'tap', target: 'ios', x: 10, y: 20 },
              replaceRefused: state.revision,
            }
          : { op: 'recover', mode, target: 'ios', revision: state.revision };
      lab.sessions[1].ok = true;
      const r = await lab.run(req);
      assert.ok(!r.cards.some((c) => c.error));
      assert.equal(r.recoveries[0].mode, mode);
      assert.equal(calls.length, mode === 'drop' ? 5 : 6);
      assert.deepEqual(
        r.flow.steps.map((s) => s.target),
        ['phone', 'tablet', 'phone', 'tablet', ...(mode === 'drop' ? [] : ['ios'])],
      );
      assert.equal(r.history.length, r.flow.steps.length + 1);
      await assert.rejects(lab.run(req), /revision/);
    },
  );
test('open relaunch targets the selected simulator and legacy appearance errors use simctl', async (t) => {
  const lab = new Lab({ native: ['ios-axe:selected:example.app'] });
  t.after(() => lab.close());
  const device = lab.native[0],
    calls = [];
  device.sim = async (...args) => calls.push(args);
  device.read = async () => ({ id: 'ios', image: 'png' });
  device.axe = async () => {
    throw Error("This Xcode's devicectl does not support devicectl device settings appearance");
  };
  await lab.run({ op: 'open', flow: {}, relaunch: true });
  await device.act({ action: 'simulate', value: 'large-text' });
  assert.deepEqual(calls, [
    ['launch', '--terminate-running-process', 'selected', 'example.app'],
    ['ui', 'selected', 'content_size', 'accessibility-large'],
  ]);
  await assert.rejects(device.act({ action: 'simulate', value: 'normal-motion' }), /devicectl/);
});
test('cursor fallback requires opt-in, unchanged unique field and known no-type failure', async () => {
  for (const scenario of ['enabled', 'off', 'changed', 'unknown', 'unsafe']) {
    let reads = 0;
    const typed = [];
    const call = async (...args) => {
      if (args[0] === 'describe-ui')
        return JSON.stringify({
          data: {
            capture: {
              snapshotID: 's',
              targets: ['w1|typeText|text-field|Name|' + (scenario === 'changed' ? ++reads : '')],
            },
          },
        });
      if (!args.includes('--agent')) return typed.push(args);
      return runBridge(async () => {
        throw Object.assign(Error(), {
          stdout: JSON.stringify({
            error: {
              code: 'targetChanged',
              message:
                scenario === 'unknown'
                  ? 'Other failure'
                  : 'The keyboard did not appear after tapping the web field, so nothing was typed.',
            },
            data: { receipt: { cleanup: scenario === 'unsafe' ? 'uncertain' : 'done' } },
          }),
        });
      }, args);
    };
    const result = interact(
      call,
      { action: 'fill', text: 'Name', value: 'Ada', cursorFallback: scenario !== 'off' },
      true,
    );
    if (scenario === 'enabled') await result;
    else await assert.rejects(result);
    assert.deepEqual(typed, scenario === 'enabled' ? [['type', 'Ada']] : []);
  }
});

test('web resolves joined accessible names, keeps clicks strict and measures after transitions', async (t) => {
  const { launch, Web } = await import('../lib/web.js');
  const browser = await launch('chromium');
  t.after(() => browser.close());
  const device = new Web(browser, { id: 'phone', width: 390, height: 844 }, 'chromium');
  const p = (device.page = await browser.newPage({ viewport: { width: 390, height: 844 } }));
  p.setDefaultTimeout(2000);
  await p.setContent(`<div role="radio" onclick="setTimeout(()=>this.textContent='Selected',130)"><span>Monthly</span> <span>Pay later</span></div>
 <button style="width:80px;height:32px">Next</button><button>Next</button>
 <div id="clip" style="width:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Text too long</div>
 <div style="width:60px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden">Many words over several lines</div>`);
  await device.act({ action: 'click', text: 'Monthly Pay later' });
  const state = await device.read();
  assert.match(state.tree, /Selected/);
  assert.match(state.tree, /"height":32/);
  assert.ok(state.metrics.controls.some((c) => c.height === 32));
  assert.deepEqual(
    state.metrics.truncated.map((t) => t.reason),
    ['ellipsis', 'line clamp'],
  );
  device.minTarget = 24;
  assert.ok(!(await device.read(true)).metrics.controls.some((c) => c.height === 32));
  await device.act({ action: 'expect', text: 'Next' });
  await assert.rejects(device.act({ action: 'click', text: 'Next' }), /strict mode/);
});

test('Android refreshes moving bounds and presses only the newest stable ref', async () => {
  const calls = [];
  let n = 0;
  const device = new Native('android:emulator-5554:org.example.walk', async (args) => {
    calls.push(args);
    if (args[0] === 'snapshot')
      return JSON.stringify({
        data: {
          nodes: [
            {
              label: 'Inbox',
              kind: 'tab',
              ref: 'e' + ++n,
              rect: { x: 10, y: n === 1 ? 50 : 70, width: 200, height: 48 },
            },
          ],
        },
      });
  });
  device.adb = async () => {};
  await device.act({ action: 'swipe', x: 10, y: 400, endX: 10, endY: 50 });
  await device.act({ action: 'click', text: 'Inbox' });
  assert.equal(n, 3);
  assert.deepEqual(calls.at(-1).slice(0, 2), ['press', '@e3']);
});
test('combined dev plans and shutdown check ownership and verify ADB disappearance', async () => {
  const { plan, platformOptions, stopDevices } = await import('../lib/dev.js');
  assert.deepEqual(plan(['ios', 'android', 'web'], { 'allow-multiple': true }), {
    native: ['ios', 'android'],
    web: true,
  });
  assert.throws(() => plan(['ios', 'ios'], {}));
  const opts = {
    'allow-multiple': true,
    install: './Demo.app',
    app: 'org.example.ios',
    'live-url': 'http://127.0.0.1:5173',
  };
  const { native } = plan(['ios', 'android', 'web'], opts);
  assert.equal(platformOptions('ios', native, opts).install, opts.install);
  assert.deepEqual(platformOptions('android', native, opts), {
    'allow-multiple': true,
    'live-url': opts['live-url'],
  });
  assert.throws(() => plan(native, { install: './Demo.apk' }));
  let running = true,
    name = 'Other';
  const id = 'emulator-5554',
    calls = [];
  const run = async (file, args) => {
    calls.push(args);
    if (args[0] === 'devices') return running ? id + '\tdevice' : '';
    if (args.at(-1) === 'name') return name + '\nOK';
    if (args.at(-1) === 'kill') running = false;
  };
  assert.equal((await stopDevices([], id, false, false, run)).length, 1);
  assert.equal(calls.length, 0);
  await assert.rejects(stopDevices([id], id, false, false, run), /another AVD/);
  name = 'Screenlab';
  await stopDevices(['selected', id], id, false, false, run);
  assert.equal(running, false);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'simctl'),
    [['simctl', 'shutdown', 'selected']],
  );
});
test('Android WebView restricts the debug endpoint to the selected app and removes forwarding on failure', async (t) => {
  const { androidRect } = await import('../lib/webview.js');
  const { createServer } = await import('node:http');
  const server = createServer((req, res) =>
    res.end(
      JSON.stringify([{ type: 'page', webSocketDebuggerUrl: 'ws://invalid.example/devtools/page/17' }]),
    ),
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = String(server.address().port),
    calls = [];
  const run = async (file, args) => {
    calls.push(args);
    return args.includes('pidof') ? '23' : port;
  };
  await assert.rejects(
    androidRect({ device: 'emulator-5554', app: 'example.app' }, 'button', run, async (url, sel) => {
      assert.equal(url, 'ws://127.0.0.1:' + port + '/devtools/page/17');
      assert.equal(sel, 'button');
      throw Error('missing');
    }),
    /missing/,
  );
  assert.equal(calls[1].at(-1), 'localabstract:webview_devtools_remote_23');
  assert.deepEqual(calls[2].slice(-3), ['forward', '--remove', 'tcp:' + port]);
});
test('native frame hints use points and density-adjusted Android pixels', async () => {
  const { smallTargets } = await import('../lib/native.js');
  const nodes = [{ role: 'AXButton', label: 'Close', frame: { x: 2, y: 2, width: 80, height: 32 } }];
  assert.equal(smallTargets(nodes, 1, 44, 'pt')[0].height, 32);
  assert.equal(smallTargets(nodes, 2, 48, 'dp')[0].height, 16);
  assert.equal(smallTargets(nodes, 1, 24, 'pt').length, 0);
});

test('a shared step resolves exact platform aliases and keeps its replayable original', async () => {
  const { lab } = workspace();
  const seen = [];
  for (const session of lab.sessions) session.act = async (s) => seen.push(s.text);
  const step = { action: 'click', text: 'Open account', labels: { ios: 'Open' } };
  const result = await lab.run({ op: 'act', step });
  assert.deepEqual(seen, ['Open account', 'Open', 'Open account']);
  assert.deepEqual(result.flow.steps, [step]);
});
test('AXe targetMissing is replaceable only when zero events were recorded', async () => {
  for (const count of [0, 1, undefined]) {
    await assert.rejects(
      runBridge(async () => {
        throw Object.assign(Error(), {
          stdout: JSON.stringify({
            error: { code: 'targetMissing', message: 'not visible' },
            data: { receipt: { enqueuedEventCount: count } },
          }),
        });
      }, ['tap', '--agent']),
      (e) => e.refused === (count === 0),
    );
  }
});
