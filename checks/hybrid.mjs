import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { send } from '../lib/server.js';
assert.ok(process.env.GITHUB_ACTIONS && process.env.RUNNER_TEMP);
const cli = resolve('bin/screenlab.js');
const web = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{padding:100px 20px;height:160vh}input,button{display:block;font:22px sans-serif;height:60px;width:260px;margin:14px}</style>
 <input autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-label="Name" placeholder="Name" id="person">
 <button onclick="this.innerText=document.getElementById('person').value==='Ada'?'Welcome':'Missing'">Join</button>`);
}).listen(0, '127.0.0.1');
await once(web, 'listening');
const port = 4782;
const child = spawn(
  process.execPath,
  [
    cli,
    'dev',
    'ios',
    '--headless',
    '--port',
    String(port),
    '--live-url',
    'http://127.0.0.1:' + web.address().port,
  ],
  { cwd: resolve(process.env.RUNNER_TEMP, 'hybrid'), stdio: 'inherit' },
);
const exit = once(child, 'exit');
async function check(input) {
  const t = Date.now();
  const {
    cards: [card],
  } = await send(port, input);
  console.log(
    input.op,
    input.step?.action,
    Date.now() - t,
    'ms',
    card.timings,
    card.captureSource,
    card.warning,
    card.tree?.slice(0, 500),
  );
  if (card.error || card.refreshError)
    console.log('Failed action:', input.step?.action, card.error || card.refreshError);
  assert.ifError(card.error || card.refreshError);
  assert.ok(card.image);
  return card;
}
try {
  let card;
  for (let i = 0; i < 900; i++) {
    if (child.exitCode !== null) throw Error('dev ended during startup');
    const state = await send(port, { op: 'state' }).catch(() => null);
    if (state?.cards.length && !state.busy) {
      card = state.cards[0];
      break;
    }
    await wait(1000);
  }
  assert.ok(card?.image, card?.error);
  console.log('Cold capture', card.timings, card.tree?.slice(0, 400));
  for (let i = 0; i < 3; i++) await check({ op: 'refresh', detail: 'image' });
  for (let i = 0; i < 6; i++) {
    card = await check({ op: 'refresh' });
    if (card.tree.includes('Join')) break;
    await wait(600);
  }
  const id = card.runtime.split(' · ')[1];
  try {
    if (!card.tree.includes('Join'))
      console.log(
        execFileSync('axe', ['describe-ui', '--agent', '--web', '--udid', id], {
          encoding: 'utf8',
        }).slice(0, 2000),
      );
    assert.match(card.tree, /Join/);
    const act = (step) => check({ op: 'act', step: { target: 'ios', ...step } });
    const failures = [];
    async function scenario(name, run) {
      try {
        await check({ op: 'open', relaunch: true, flow: { steps: [] } });
        await act({ action: 'expect', text: 'Join' });
        await run();
        console.log('Passed', name);
      } catch (e) {
        console.error('Failed scenario', name, e.message.slice(0, 300));
        failures.push(e);
      }
    }
    await scenario('relaunch and recover', async () => {
      const failed = await send(port, {
        op: 'act',
        step: { target: 'ios', action: 'expect', text: 'Nonexistent control' },
      });
      assert.match(failed.cards[0].error, /not visible/);
      await check({ op: 'recover', mode: 'drop', target: 'ios', revision: failed.revision });
      console.log('Dropped a failed iOS assertion without restarting');
      await act({ action: 'expect', text: 'Name' });
    });
    await scenario('shared step with reviewed iOS points and replacement text', async () => {
      const iosPoint = { x: 110, y: 150 };
      await act({ action: 'fill', text: 'Name', iosPoint, value: 'Test' });
      await act({ action: 'expect', text: 'Name', value: 'Test' });
      await act({ action: 'fill', text: 'Name', iosPoint, value: 'Ada', clear: true });
      await act({ action: 'expect', text: 'Name', value: 'Ada' });
      const clicked = await act({ action: 'click', text: 'Join', iosPoint: { x: 110, y: 220 } });
      assert.equal(clicked.coordinateUnit, 'points');
      assert.equal(clicked.changed, true);
      await act({ action: 'expect', text: 'Welcome' });
    });
    await scenario('label fill and value', async () => {
      await act({ action: 'fill', text: 'Name', value: 'Ada', cursorFallback: true });
      await act({ action: 'expect', text: 'Name', value: 'Ada' });
    });
    await scenario('coordinate journey', async () => {
      await act({ action: 'tap', x: 110, y: 150 });
      await act({ action: 'type', value: 'Ada' });
      // Assert the WebKit label, then use the same coordinate route as a cursor-driven agent.
      await act({ action: 'expect', text: 'Name', value: 'Ada' });
      await act({ action: 'tap', x: 110, y: 220 });
      await act({ action: 'expect', text: 'Welcome' });
      await act({ action: 'swipe', x: 190, y: 370, endX: 190, endY: 220 });
      await check({ op: 'replay' });
      console.log('Coordinate journey verified, including replay');
    });
    await scenario('label click', async () => {
      await act({ action: 'expect', text: 'Join' });
      await act({ action: 'click', text: 'Join' });
      await act({ action: 'expect', text: 'Missing' });
    });
    if (failures.length) throw new AggregateError(failures, 'Hybrid scenarios failed');
  } finally {
    execFileSync(process.execPath, [cli, 'stop', '--port', String(port)], { stdio: 'inherit' });
    assert.equal((await exit)[0], 0);
    assert.ok(
      Object.values(JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', '--json'])).devices)
        .flat()
        .some((d) => d.udid === id && d.state === 'Shutdown'),
    );
    console.log('Simulator shutdown confirmed');
  }
} finally {
  web.close();
  if (child.exitCode === null) child.kill();
}
