import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { boot, command } from '../lib/project.js';
import { Lab } from '../lib/lab.js';

const device = process.env.TEST_DEVICE;
assert.ok(device && process.env.GITHUB_ACTIONS, 'Use a disposable CI simulator');
await assert.rejects(
  boot('ios', (file, args) => {
    assert.ok((file === 'xcrun' && args[1] === 'list') || (file === 'adb' && args[0] === 'devices'));
    return command(file, args);
  }),
  /Device already running or starting: iPhone/,
);
console.log('Running simulator prevented a second boot');
const lab = new Lab({ native: ['ios-preview:' + device + ':com.apple.Preferences'] });
await mkdir('.screenlab/proof', { recursive: true });
async function capture(mode, name) {
  console.log('Switch appearance to', mode);
  execFileSync('xcrun', ['simctl', 'ui', device, 'appearance', mode], {
    timeout: 240000,
    killSignal: 'SIGKILL',
  });
  await wait(4000);
  const {
    cards: [card],
    history,
  } = await lab.run({ op: 'refresh' });
  if (card.error || card.refreshError) throw Error(card.error || card.refreshError);
  assert.ok(card.preview && card.width > 300 && card.image && history.length === 1);
  await writeFile('.screenlab/proof/' + name + '.png', Buffer.from(card.image, 'base64'));
  console.log(mode, card.width, card.height, card.environment);
  assert.equal(card.environment.theme, mode);
  assert.match(card.environment.model, /iPhone/);
  assert.match(card.environment.os, /iOS /);
  return card.image;
}
try {
  const initial = await lab.run({ op: 'open', flow: {} });
  if (initial.cards[0].error) throw Error(initial.cards[0].errorInfo?.detail || initial.cards[0].error);
  console.log('Captured iOS Settings');
  const light = await capture('light', 'open');
  const dark = await capture('dark', 'verified');
  assert.ok(light !== dark);
} finally {
  await lab.close();
}
