import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Lab } from '../lib/lab.js';

const device = process.env.TEST_DEVICE;
assert.ok(process.env.GITHUB_ACTIONS && device);
const lab = new Lab({ native: ['ios-axe:' + device + ':org.example.ScreenlabPermissionProbe'] });
async function capture(req) {
  const {
    cards: [card],
  } = await lab.run(req);
  console.log(req.step?.action ?? req.op, card.tree?.slice(0, 1600));
  assert.ifError(card.error || card.refreshError);
  return card;
}
async function observe(re) {
  for (let i = 0; i < 4; i++) {
    await wait(500);
    const card = await capture({ op: 'refresh', target: 'ios' });
    const match = card.tree?.match(re);
    if (match) return match[0];
  }
  assert.fail('The visible controls did not include ' + re);
}
try {
  await capture({ op: 'open', flow: {}, relaunch: true });
  await observe(/Ask for microphone/);
  await capture({ op: 'act', step: { action: 'click', target: 'ios', text: 'Ask for microphone' } });
  const label = await observe(/Don.t Allow/i);
  await capture({ op: 'act', step: { action: 'dialog', target: 'ios', text: label } });
  await observe(/Access refused/);
  assert.equal(await lab.native[0].authorization(), 'denied');
  console.log('System prompt refusal confirmed in the app and permission store');
} finally {
  await lab.close();
}
