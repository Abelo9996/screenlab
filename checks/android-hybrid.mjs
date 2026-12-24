import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { join } from 'node:path';
import { Lab } from '../lib/lab.js';
import { project, command, sdkPaths } from '../lib/project.js';
import { buildApp } from '../lib/build.js';

const device = process.env.TEST_DEVICE;
assert.ok(process.env.GITHUB_ACTIONS && /^emulator-\d+$/.test(device));
sdkPaths();
const info = project();
assert.equal(info.android, 'org.example.walk');
const apk = await buildApp('android', info.framework, device, null, (file, args) =>
  command(file, args, { timeout: 600000, maxBuffer: 16 * 1024 * 1024 }),
);
await command('adb', ['-s', device, 'install', apk]);
const lab = new Lab({ native: ['android:' + device + ':' + info.android] });
try {
  await lab.run({ op: 'open', flow: {} });
  let card;
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait(1200);
    [card] = (await lab.run({ op: 'refresh' })).cards;
    assert.ifError(card.error || card.refreshError);
    if (card.tree?.includes('Join')) break;
  }
  assert.ok(card.image);
  await writeFile(
    join(process.env.GITHUB_WORKSPACE, '.screenlab/proof/webview.png'),
    Buffer.from(card.image, 'base64'),
  );
  assert.match(card.tree, /Join/);
  const { rect } = await lab.run({ op: 'rect', target: 'android', selector: '#join' });
  assert.ok(rect.width > 0 && rect.height > 0);
  console.log('WebView button rect', rect);
  console.log('Android WebView snapshot', card.tree?.slice(0, 1200));
  const x = Math.floor(card.width / 2);
  const drive = async (step) => {
    const {
      cards: [next],
    } = await lab.run({ op: 'act', step: { ...step, target: 'android' } });
    assert.ifError(next.error || next.refreshError);
    return next;
  };
  const second = await drive({ action: 'click', text: 'Plan', role: 'button', index: 1 });
  assert.match(second.tree, /Second/);
  assert.doesNotMatch(second.tree, /Wrong/);
  assert.equal(second.changed, true);
  assert.equal(second.coordinateUnit, 'pixels');
  console.log('Verified repeated Android label and changed signal');
  await drive({
    action: 'swipe',
    x,
    y: Math.floor(card.height * 0.72),
    endX: x,
    endY: Math.floor(card.height * 0.3),
  });
  const refreshed = await lab.run({ op: 'refresh', target: 'android' });
  assert.match(refreshed.cards[0].tree, /Library/);
  const opened = await drive({ action: 'click', text: 'Library' });
  assert.match(opened.tree, /Opened/);
  console.log('Verified fixed control after swipe and refresh');
  const form = await drive({ action: 'click', text: 'Form' });
  console.log('Form controls', form.tree?.slice(0, 1800));
  const select = await drive({ action: 'click', text: 'Daily' });
  console.log('Options', select.tree?.slice(0, 1200));
  const picked = await drive({ action: 'pick', text: 'Monthly' });
  assert.match(picked.tree, /Monthly/);
  const date = await drive({ action: 'date', text: 'Visit date', value: '2026-12-24' });
  console.log('Date entered', date.tree?.slice(0, 1400));
  assert.match(date.tree, /2026-12-24/);
  const input = await drive({ action: 'fill', text: 'City', value: '東京' });
  console.log('City entered', input.tree?.slice(0, 1400));
  assert.match(input.tree, /東京/);
  console.log('Verified picker, date and Unicode input');
  for (const value of ['grant', 'deny', 'reset']) {
    const result = await lab.run({
      op: 'act',
      step: { action: 'permission', target: 'android', text: 'microphone', value },
    });
    const event = result.operation.events[0];
    console.log('Android microphone', value, event.permission, event.error);
    assert.ok(event.permission?.verified && !event.error);
  }
  console.log('Visible labels', { name: /Name/.test(card.tree), join: /Join/.test(card.tree) });
} finally {
  await lab.close();
}
