import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Lab } from '../lib/lab.js';

const platform = process.argv[2];
const device = process.env.TEST_DEVICE;
assert.ok(
  device && ['android', 'ios'].includes(platform),
  'Select a disposable English-language simulator or emulator with TEST_DEVICE',
);
const [app, from, to] =
  platform === 'ios'
    ? ['com.apple.Preferences', 'General', 'About']
    : ['com.android.settings', 'Network & internet', 'Airplane mode'];
const lab = new Lab({
  native: [(platform === 'ios' ? 'ios-axe' : platform) + ':' + device + ':' + app],
});
await mkdir('.screenlab/proof', { recursive: true });
async function check(req, name) {
  const {
    cards: [card],
  } = await lab.run(req);
  if (card.image)
    await writeFile('.screenlab/proof/' + name + '.png', Buffer.from(card.image, 'base64'));
  if (card.error) throw Error(card.error);
  assert.ok(card.tree?.trim() && card.image && card.width > 200 && card.height > 200);
  console.log(name, platform, card.width, card.height, 'tree characters', card.tree.length);
  if (process.env.GITHUB_ACTIONS) console.log(card.tree.slice(0, 2200));
  return card;
}
try {
  const initial = await check({ op: 'open', flow: {} }, 'open');
  const result = await check({ op: 'act', step: { action: 'click', text: from } }, 'click');
  const end = await check({ op: 'act', step: { action: 'expect', text: to } }, 'verified');
  assert.ok(initial.image !== end.image);
  assert.notEqual(initial.tree, result.tree);
  console.log('Verified', from, '→', to);
} finally {
  await lab.close();
}
