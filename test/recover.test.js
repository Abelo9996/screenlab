import test from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../lib/lab.js';

function fakeScreen(failures) {
  let opens = 0;
  return {
    id: 'ios',
    app: 'org.example.app',
    get opens() {
      return opens;
    },
    async open() {
      if (opens++ < failures) throw Error('No translation object returned for simulator');
    },
    async read() {
      return { id: 'ios', image: 'AAAA', width: 2, height: 2, timings: { totalMs: 1 } };
    },
    async close() {},
  };
}

test('refresh retries a screen whose launch failed and clears the error', async () => {
  const lab = new Lab();
  const screen = fakeScreen(1);
  lab.native = [screen];
  let state = await lab.run({ op: 'open', flow: { steps: [] } });
  assert.match(state.cards[0].error, /translation object/);
  assert.equal(state.cards[0].image, undefined);

  state = await lab.run({ op: 'refresh', target: 'ios' });
  assert.equal(screen.opens, 2);
  assert.equal(state.cards[0].error, undefined);
  assert.equal(state.cards[0].launchFailed, undefined);
  assert.equal(state.cards[0].image, 'AAAA');
  assert.deepEqual(state.history[0].events[0], { id: 'ios', overflow: undefined, recovered: true });
  await lab.close();
});

test('a launch that keeps failing reports refreshError and keeps the card', async () => {
  const lab = new Lab();
  lab.native = [fakeScreen(5)];
  await lab.run({ op: 'open', flow: { steps: [] } });
  const state = await lab.run({ op: 'refresh' });
  assert.match(state.cards[0].error, /translation object/);
  assert.match(state.cards[0].refreshError, /translation object/);
  await lab.close();
});
