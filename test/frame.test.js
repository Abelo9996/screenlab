import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { reframe, downscale } from '../lib/frame.js';
import { Lab } from '../lib/lab.js';

function solid(width, height, rgba) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(rgba, i);
  return PNG.sync.write(png);
}

test('downscale keeps colour and aspect ratio', () => {
  const out = PNG.sync.read(downscale(PNG.sync.read(solid(1206, 2622, [10, 120, 200, 255])), 402));
  assert.equal(out.width, 402);
  assert.equal(out.height, 874);
  assert.deepEqual([...out.data.subarray(0, 4)], [10, 120, 200, 255]);
});

test('reframe shrinks the reply and keeps scale in pixels per point', async () => {
  const card = {
    id: 'ios',
    width: 1206,
    height: 2622,
    scale: 3,
    image: solid(1206, 2622, [0, 0, 0, 255]).toString('base64'),
  };
  const small = await reframe(card, { width: 402 });
  assert.equal(small.width, 402);
  assert.equal(small.scale, 1);
  assert.equal(PNG.sync.read(Buffer.from(small.image, 'base64')).width, 402);
  assert.equal(card.width, 1206, 'input card untouched');
  assert.equal(await reframe(card, {}), card);
  await assert.rejects(reframe(card, { format: 'jpeg' }, 'linux'), /macOS/);
  const portable = await reframe(card, { width: 402 }, 'linux');
  assert.equal(PNG.sync.read(Buffer.from(portable.image, 'base64')).width, 402);
});

test('jpeg frames on macOS', { skip: process.platform !== 'darwin' }, async () => {
  const card = {
    id: 'ios',
    width: 300,
    height: 600,
    image: solid(300, 600, [255, 0, 0, 255]).toString('base64'),
  };
  const out = await reframe(card, { format: 'jpeg', width: 150 });
  assert.equal(out.imageType, 'image/jpeg');
  assert.equal(Buffer.from(out.image, 'base64').readUInt16BE(0), 0xffd8);
});

test('frame changes only the reply, not the stored card', async () => {
  const lab = new Lab();
  const image = solid(400, 800, [1, 2, 3, 255]).toString('base64');
  lab.native = [
    {
      id: 'ios',
      app: 'x',
      async open() {},
      async read() {
        return { id: 'ios', image, width: 400, height: 800, scale: 2 };
      },
      async close() {},
    },
  ];
  await lab.run({ op: 'open', flow: { steps: [] } });
  const reply = await lab.run({ op: 'state', frame: { width: 200 } });
  assert.equal(reply.cards[0].width, 200);
  assert.equal(reply.cards[0].scale, 1);
  assert.equal(lab.state().cards[0].width, 400);
  assert.equal(lab.state().cards[0].image, image);
  await lab.close();
});

test('AXe downscaling uses physical PNG size while preserving the tap grid', async () => {
  const card = {
    id: 'ios',
    axe: true,
    width: 402,
    height: 874,
    scale: 3,
    image: solid(1206, 2622, [0, 0, 0, 255]).toString('base64'),
  };
  for (const width of [603, 402, 201]) {
    const reply = await reframe(card, { width }, 'linux');
    assert.equal(PNG.sync.read(Buffer.from(reply.image, 'base64')).width, width);
    assert.equal(reply.width, 402);
    assert.equal(reply.height, 874);
    assert.equal(reply.imageWidth, width);
    assert.equal(reply.scale, width / 402);
    assert.equal(width / 2 / reply.scale, 201);
  }
});
