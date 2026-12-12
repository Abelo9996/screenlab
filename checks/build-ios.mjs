import { nativeDev } from '../lib/project.js';
import { Lab } from '../lib/lab.js';
import assert from 'node:assert/strict';
assert.ok(process.env.GITHUB_ACTIONS);
process.chdir('node_modules/agent-device/dist/apple/runner/AgentDeviceRunner');
const target = await nativeDev('ios', { preview: true });
assert.ok(target.startsWith('ios-preview:' + process.env.TEST_DEVICE + ':'));
console.log('Built and installed simulator project');
const lab = new Lab({ native: [target] });
try {
  const state = await lab.run({ op: 'open', flow: {} });
  assert.ifError(state.cards[0].error);
  assert.ok(state.cards[0].image);
  console.log('Captured installed app');
} finally {
  await lab.close();
}
