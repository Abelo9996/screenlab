import test from 'node:test';
import assert from 'node:assert/strict';
import { Lab, command } from '../lib/lab.js';
import { Web, launch } from '../lib/web.js';
import { Native } from '../lib/native.js';
import { interact } from '../lib/ios.js';

function workspace() {
  const lab = new Lab(),
    calls = [];
  lab.flow = { steps: [] };
  lab.history = [{ action: 'open', events: [] }];
  lab.sessions = ['phone', 'wide', 'ios', 'android'].map((id) => ({
    id,
    axe: id === 'ios',
    spec: ['phone', 'wide'].includes(id) ? { id } : undefined,
    async act(s) {
      calls.push([id, s]);
    },
    async read(live, detail) {
      calls.push([id, detail]);
      return { id, image: 'same', width: 400, height: 800, tree: 'ok' };
    },
  }));
  lab.native = lab.sessions.slice(2);
  lab.cards = lab.sessions.map(({ id }) => ({ id, image: 'same', width: 400, height: 800, tree: 'ok' }));
  return { lab, calls };
}
test('tap feedback and fractions use the selected grid and keep light replies small', async () => {
  const { lab, calls } = workspace();
  const step = { target: 'ios', action: 'tap', unit: 'fraction', x: 0.25, y: 1 };
  const r = await lab.run({ op: 'act', step, detail: 'light' });
  assert.deepEqual(calls, [
    ['ios', { target: 'ios', action: 'tap', x: 100, y: 799 }],
    ['ios', 'image'],
  ]);
  assert.equal(r.operation.events[0].changed, false);
  assert.equal(r.cards[2].coordinateUnit, 'points');
  assert.ok(r.cards[2].changeWarning);
  assert.ok(r.cards.every((c) => !c.image && !c.tree));
  assert.equal(r.flow.steps[0].unit, 'fraction');
  assert.throws(() => command.parse({ op: 'act', step: { ...step, x: 1.1 } }));
  lab.sessions[3].read = async () => ({ id: 'android', image: 'different' });
  assert.equal(
    (await lab.run({ op: 'act', step: { ...step, target: 'android' } })).cards[3].changed,
    true,
  );
});
test('paused native screens stay out of refresh and recorded broadcasts', async () => {
  const { lab, calls } = workspace();
  await lab.run({ op: 'pause', target: 'ios', paused: true });
  await lab.run({ op: 'refresh' });
  const state = await lab.run({ op: 'act', step: { action: 'click', text: 'Next' } });
  assert.deepEqual(state.flow.steps[0].exclude, ['ios']);
  assert.ok(state.cards[2].paused);
  assert.ok(calls.every(([id]) => id !== 'ios'));
  await assert.rejects(lab.run({ op: 'act', step: { action: 'home', target: 'ios' } }), /paused/);
  await lab.run({ op: 'pause', target: 'ios', paused: false });
  await lab.run({ op: 'refresh', target: 'ios' });
  assert.equal(calls.at(-1)[0], 'ios');
});
test('web-only step isolates old device failures and attributes raw detail to its step', async () => {
  const { lab, calls } = workspace();
  lab.sessions[2].act = async () => {
    throw Error('locator.click: Timeout 5000ms exceeded.\n\x1b[2mCall log:\x1b[0m dump');
  };
  const r = await lab.run({ op: 'act', step: { action: 'click', text: 'Missing', target: 'ios' } });
  const card = r.cards[2];
  assert.doesNotMatch(card.error, /dump|\x1b/);
  assert.equal(card.errorInfo.step, 1);
  assert.equal(card.errorInfo.cause, 'timeout');
  assert.match(card.errorInfo.detail, /dump/);
  calls.length = 0;
  const next = await lab.run({ op: 'act', step: { action: 'click', text: 'Next', target: 'web' } });
  assert.deepEqual(
    next.operation.events.map((e) => e.id),
    ['phone', 'wide'],
  );
  assert.ok(next.operation.events.every((e) => !e.error));
  assert.equal(next.cards[2].errorInfo.step, 1);
  assert.ok(calls.every(([id]) => id === 'phone' || id === 'wide'));
});
test('inert controls are absent from matching, trees and metrics and offscreen controls are explained', async (t) => {
  const browser = await launch('chromium');
  t.after(() => browser.close());
  const d = new Web(browser, { id: 'phone', width: 375, height: 600 }, 'chromium');
  const p = (d.page = await browser.newPage({ viewport: { width: 375, height: 600 } }));
  p.setDefaultTimeout(2000);
  await p.setContent(
    '<main inert><button id="background">Next</button><button>Unreachable</button></main><section><button id="modal" onclick="this.textContent=\'Done\'">Next</button></section>',
  );
  await d.act({ action: 'click', text: 'Next' });
  const c = await d.read();
  assert.match(c.tree, /Done/);
  assert.doesNotMatch(c.tree, /Unreachable|background/);
  assert.deepEqual(
    c.metrics.frames.map((f) => f.element),
    ['#modal'],
  );
  await p.setContent('<button style="position:absolute;top:900px">Low</button>');
  const { metrics } = await d.read();
  assert.equal(metrics.frames.length, 0);
  assert.equal(metrics.offscreen, 1);
  assert.match(metrics.framesNote, /viewport/);
});
test('Android resolves role and index from fresh snapshots and rejects missing candidates', async () => {
  const calls = [];
  const d = new Native('android:emulator-5554:org.example.demo', async (args) => {
    calls.push(args);
    if (args[0] === 'snapshot')
      return JSON.stringify({
        nodes: ['heading', 'button', 'button'].map((kind, i) => ({
          ref: 'e' + i,
          kind,
          label: 'Plan',
          rect: { x: 0, y: 10 * i, width: 20, height: 10 },
        })),
      });
  });
  const click = { action: 'click', text: 'Plan', role: 'button' };
  await assert.rejects(d.act(click), /2 eligible/);
  await d.act({ ...click, index: 1 });
  assert.deepEqual(calls.at(-1).slice(0, 2), ['press', '@e2']);
  await assert.rejects(d.act({ ...click, index: 2 }), /2 eligible/);
  assert.equal(calls.filter((c) => c[0] === 'press').length, 1);
});
test('iOS replacement selects all before typing and fails closed on partial delivery', async () => {
  const calls = [];
  const fake = async (...args) => {
    calls.push(args);
    if (args.includes('--minimal-keys')) return '[]';
    if (args.includes('--web'))
      return JSON.stringify({
        data: { capture: { snapshotID: 's', targets: ['w1|typeText|text-field|First  name|Old'] } },
      });
  };
  const s = { action: 'fill', text: 'First name', value: 'New', clear: true };
  await interact(fake, s, true);
  assert.deepEqual(calls.at(-2), [
    'key-combo',
    '--modifiers',
    '227',
    '--key',
    '4',
    '--agent',
    '--snapshot-id',
    's',
    '--ref',
    'w1',
  ]);
  assert.deepEqual(calls.at(-1), ['type', 'New']);
  await interact(fake, { ...s, iosPoint: { x: 100, y: 120 } }, true);
  assert.deepEqual(
    calls.slice(-3).map((c) => c[0]),
    ['tap', 'key-combo', 'type'],
  );
  const previous = calls.length;
  await assert.rejects(
    interact(
      async (...args) => {
        if (args[0] === 'key-combo') throw Error('AXe inputIncomplete');
        return fake(...args);
      },
      s,
      true,
    ),
    /inputIncomplete/,
  );
  assert.deepEqual(
    calls.slice(previous).map((c) => c[0]),
    ['describe-ui'],
  );
});
test('scoped agent evidence excludes untouched images while dashboard responses preserve the wall', async () => {
  const { lab } = workspace();
  const req = { op: 'act', step: { action: 'click', text: 'Next', target: 'web' } };
  const scoped = await lab.run(req, undefined, true);
  assert.deepEqual(
    scoped.cards.filter((c) => c.image).map((c) => c.id),
    ['phone', 'wide'],
  );
  const wall = await lab.run(req);
  assert.equal(wall.cards.filter((c) => c.image).length, 4);
});
test('web-only --live-url plan does not need a native target', async () => {
  const { plan } = await import('../lib/dev.js');
  assert.deepEqual(plan(['web'], { 'live-url': 'http://127.0.0.1:5173' }), { native: [], web: true });
});
