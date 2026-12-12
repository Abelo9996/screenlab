import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { renderFrame, connectLab, createWorkspace } from 'screenlab';

const pixel = new PNG({ width: 1, height: 1 });
pixel.data.set([100, 200, 255, 255]);
const image = PNG.sync.write(pixel).toString('base64');
const state = {
  engine: 'chromium',
  history: [{ action: 'click' }],
  cards: [
    { id: 'phone', image, width: 390, height: 844, title: '\x1b]0;bad\x07\n', metrics: { excess: 34 } },
    { id: 'tablet', error: '\x1b[2Jfailed' },
  ],
};
test('bounded terminal output escapes page-controlled fields', () => {
  const frame = renderFrame(state, { columns: 70, rows: 13 });
  assert.equal(frame.split('\n').length, 13);
  assert.ok(frame.split('\n').every((line) => line.length <= 70));
  assert.doesNotMatch(frame, /\x1b|\x07/);
  assert.match(frame, /Overflow \+34px/);
  assert.match(frame, /FAILED/);
  const color = renderFrame(state, { target: 'phone', color: true });
  assert.match(color, /\x1b\[38;2;100;200;255/);
  assert.doesNotMatch(color, /tablet|\x1b\]/);
  assert.deepEqual(
    renderFrame(state, { columns: 8, rows: 2 })
      .split('\n')
      .map((l) => l.length),
    [8, 8],
  );
});
test('CLI hosts may create, attach to and close a shared workspace', async () => {
  const host = await createWorkspace();
  try {
    const client = connectLab({ port: Number(new URL(host.url).port) });
    assert.equal(await client.frame(), 'Open a URL in Screenlab');
    assert.equal((await host.request({ op: 'state' })).revision, 0);
    assert.equal((await fetch(host.url)).status, 200);
  } finally {
    await host.close();
  }
  await assert.rejects(fetch(host.url));
});
