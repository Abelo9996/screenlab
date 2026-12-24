import { Lab } from '../lib/lab.js';
import { serve } from '../lib/server.js';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
const platform = process.argv[2],
  device = process.env.TEST_DEVICE;
assert.ok(process.env.GITHUB_ACTIONS && device && ['ios', 'android'].includes(platform));
const native =
  platform === 'ios'
    ? 'ios-axe:' + device + ':com.apple.Preferences'
    : 'android:' + device + ':com.android.settings';
const site = createServer(async (req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (
    !/^(index\.html|player\.(css|js)|frames\/(before|after)-(android|ios|phone|tablet|laptop)\.png)$/.test(
      file,
    )
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    'Content-Type',
    { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' }[
      file.split('.').pop()
    ],
  );
  res.end(await readFile(new URL('../docs/' + file, import.meta.url)));
});
site.listen(0, '127.0.0.1');
await once(site, 'listening');
const lab = new Lab({ native: [native] });
const { server, url } = await serve(lab, 0);
try {
  const state = await lab.run({
    op: 'open',
    flow: {
      url: 'http://127.0.0.1:' + site.address().port,
      screens: [{ id: 'web', width: 990, height: 700 }],
    },
  });
  for (const card of state.cards) {
    assert.ifError(card.error);
    assert.ok(
      card.image && card.tree,
      card.id + ' missing ' + (!card.image ? 'capture' : 'tree') + ' ' + (card.warning || ''),
    );
  }
  console.log(
    'Both screens ready',
    state.cards.map((c) => c.id),
  );
  const abort = new AbortController();
  try {
    const res = await fetch(url + '/api', {
      method: 'POST',
      headers: { origin: url, 'x-screenlab': '1' },
      body: JSON.stringify({ op: 'live' }),
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]),
    });
    assert.ok(res.ok);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    const read = async (expected) => {
      const remaining = new Set(expected);
      while (remaining.size) {
        while (!buf.includes('\n')) {
          const part = await reader.read();
          assert.ok(!part.done, 'Video stopped before a frame arrived');
          buf += part.value;
        }
        const i = buf.indexOf('\n');
        const frame = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (frame.e !== 'frame' || !remaining.has(frame.id)) continue;
        const bytes = Buffer.from(frame.data, 'base64');
        if (frame.kind === 'h264') {
          assert.equal(frame.id, 'android');
          assert.ok(bytes.length > 5 && bytes.readUInt32BE(0) === 1);
        } else if (frame.kind === 'png') {
          assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
        } else {
          assert.equal(frame.kind, 'jpeg');
          assert.equal(bytes.readUInt16BE(0), 0xffd8);
          assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9);
        }
        console.log('Video frame', frame.id, frame.kind, bytes.length);
        remaining.delete(frame.id);
      }
    };
    const initial = read(['web', platform]);
    initial.catch(() => {});
    await wait(2500);
    const result = await lab.run({
      op: 'act',
      step: {
        action: 'click',
        text: platform === 'ios' ? 'General' : 'Network & internet',
        target: platform,
      },
    });
    assert.ifError(result.cards[1].error);
    assert.equal(result.cards[0].image === state.cards[0].image, true);
    await initial;
    await read([platform]);
  } finally {
    abort.abort();
  }
} finally {
  await lab.close();
  server.close();
  site.close();
}
