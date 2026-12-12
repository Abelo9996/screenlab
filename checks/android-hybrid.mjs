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
  console.log('Android WebView snapshot', card.tree?.slice(0, 1200));
  console.log('Visible labels', { name: /Name/.test(card.tree), join: /Join/.test(card.tree) });
} finally {
  await lab.close();
}
