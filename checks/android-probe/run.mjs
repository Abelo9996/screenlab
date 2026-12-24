import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { Lab } from '../../lib/lab.js';
import { setTimeout as wait } from 'node:timers/promises';

const device = process.env.TEST_DEVICE;
assert.ok(process.env.GITHUB_ACTIONS && /^emulator-\d+$/.test(device));
const app = 'org.example.screenlabprobe';
const lab = new Lab({ native: ['android:' + device + ':' + app] });
const tests = [];
const send = async (req) => {
  const c = (await lab.run(req)).cards[0];
  console.log(
    req.step?.action || req.op,
    c.error || '',
    c.environment?.foregroundPackage,
    c.tree?.match(/"label":"[^"]+"/g)?.slice(0, 35),
  );
  assert.ifError(c.error || c.refreshError);
  return c;
};
const act = (action, text) => send({ op: 'act', step: { action, text, target: 'android' } });
async function see(pattern) {
  for (let n = 0; n < 4; n++) {
    await wait(600);
    const c = await send({ op: 'refresh', target: 'android' });
    if (pattern.test(c.tree)) return c;
  }
  assert.fail('Missing ' + pattern);
}
async function check(name, fn) {
  try {
    const c = await send({ op: 'open', flow: {} });
    console.log(c.environment);
    await fn();
    console.log('Verified ' + name);
  } catch (e) {
    console.error(name, e.message);
    tests.push(name);
  }
}
try {
  await check('microphone refusal', async () => {
    await act('click', 'Ask for microphone');
    const dialog = await see(/Don.t allow/i);
    assert.equal(dialog.environment.appFocused, false);
    assert.match(dialog.warning, /has focus/);
    const label = dialog.tree.match(/Don.t allow/i)[0];
    await act('dialog', label);
    await see(/Access refused/);
  });
  await check('document contents', async () => {
    await act('click', 'Choose document');
    await see(/screenlab-check\.txt/);
    await act('file', 'screenlab-check.txt');
    const result = await see(/Document verified/);
    assert.equal(result.environment.foregroundPackage, app);
  });
  await check('long page footer', async () => {
    await act('click', 'Long page');
    await see(/First/);
    for (let i = 0; i < 5; i++) {
      await send({
        op: 'act',
        step: {
          action: 'swipe',
          target: 'android',
          unit: 'fraction',
          x: 0.5,
          y: 0.82,
          endX: 0.5,
          endY: 0.18,
          ms: 320,
        },
      });
    }
    const c = await see(/End of document/);
    assert.equal(c.environment.textSize, '1.0');
    const png = PNG.sync.read(Buffer.from(c.image, 'base64'));
    let matches = 0;
    for (let i = 0; i < png.data.length; i += 4)
      if (png.data[i] < 8 && Math.abs(png.data[i + 1] - 186) < 8 && Math.abs(png.data[i + 2] - 133) < 8)
        matches++;
    const ratio = matches / (png.width * png.height);
    console.log('Footer pixel fraction', ratio, 'renderer', c.environment.graphics);
    assert.ok(ratio > 0.22);
  });
  await check('deny prevents a new prompt', async () => {
    await send({
      op: 'act',
      step: { action: 'permission', target: 'android', text: 'microphone', value: 'reset' },
    });
    await send({
      op: 'act',
      step: { action: 'permission', target: 'android', text: 'microphone', value: 'deny' },
    });
    await send({ op: 'open', flow: {} });
    await act('click', 'Ask for microphone');
    await see(/Access refused/);
  });
  await check('reset allows a new prompt', async () => {
    await send({
      op: 'act',
      step: { action: 'permission', target: 'android', text: 'microphone', value: 'reset' },
    });
    await send({ op: 'open', flow: {} });
    await act('click', 'Ask for microphone');
    const prompt = await see(/Don.t allow/i);
    await act('dialog', prompt.tree.match(/Don.t allow/i)[0]);
    await see(/Access refused/);
  });
  assert.deepEqual(tests, []);
} finally {
  await lab.close();
}
