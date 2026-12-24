import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Frames, jpegs, Live, recordSize } from '../lib/live.js';
import { aimed } from '../lib/feedback.js';

const nal = (type, ...body) => Buffer.from([0, 0, 0, 1, 0x60 | type, ...body]);
test('H.264 bytes become whole frames even when split anywhere, and a still screen is not held back', async () => {
  const stream = Buffer.concat([nal(7, 66, 192, 41), nal(8, 9), nal(5, 1, 2, 3), nal(1, 4), nal(1, 5)]);
  for (const size of [1, 3, 7, stream.length]) {
    const got = [];
    const frames = new Frames((data, key) => got.push([key, data.length]));
    for (let i = 0; i < stream.length; i += size) frames.push(stream.subarray(i, i + size));
    await wait(60);
    frames.close();
    assert.deepEqual(got.map(([key]) => key), [true, false, false], 'chunks of ' + size);
    assert.ok(got[0][1] > got[1][1], 'the key frame carries its parameter sets');
  }
});
test('JPEG splitting and recorder sizes', () => {
  const got = [];
  const read = jpegs((j) => got.push(j.length));
  const one = Buffer.from([255, 216, 1, 2, 255, 217]);
  read(Buffer.concat([one, one.subarray(0, 3)]));
  read(one.subarray(3));
  assert.deepEqual(got, [6, 6]);
  assert.equal(recordSize(1080, 2400), '540x1200');
  assert.equal(recordSize(2400, 1080), '1200x540');
});
test('a labelled native step is aimed at its control', () => {
  const card = { width: 400, height: 800, tree: JSON.stringify({ label: 'Save', frame: { x: 100, y: 200, width: 200, height: 40 } }) };
  assert.deepEqual(aimed({ text: 'Save' }, card), { x: 0.5, y: 0.275 });
  assert.deepEqual(aimed({ x: 40, y: 80 }, card), { x: 0.1, y: 0.1 });
  assert.equal(aimed({ text: 'Other' }, card), undefined);
});
const client = () => {
  const lines = [];
  return { lines, writableLength: 0, writeHead() {}, flushHeaders() {}, once(_, fn) { this.leave = fn; }, write(l) { lines.push(JSON.parse(l)); return true; }, end() {} };
};
test('live feed: late viewers get the picture, pausing stops the source, a dead source falls back to pictures', async () => {
  const device = { id: 'android' };
  const lab = { listeners: new Set(), sessions: [device], cards: [{ width: 1080, height: 2400 }], paused: new Set() };
  let out, stops = 0, starts = 0, polled = 0;
  const live = new Live(lab, () => ({ revision: 1 }), {
    android: (_, o) => { starts++; out = o; return () => stops++; },
    pictures: () => { polled++; return () => {}; },
  });
  const first = client();
  live.add(first);
  await wait(5);
  out.image('h264', 'a2V5', true);
  out.image('h264', 'ZGVsdGE=', false);
  const second = client();
  live.add(second);
  assert.deepEqual(second.lines.filter((l) => l.e === 'frame').map((l) => l.key), [true, false]);
  first.writableLength = 9e6;
  out.image('h264', 'ZGVsdGE=', false);
  first.writableLength = 0;
  out.image('h264', 'ZGVsdGE=', false);
  assert.equal(first.lines.filter((l) => l.key).length, 2, 'a viewer that fell behind restarts at a full frame');
  lab.paused.add('android');
  live.reconcile();
  assert.equal(stops, 1);
  lab.paused.clear();
  live.reconcile();
  await wait(5);
  assert.equal(starts, 2);
  for (let i = 0; i < 4 && !device.poll; i++) {
    out.end();
    await wait(700 * (i + 1));
  }
  live.reconcile();
  await wait(1300);
  assert.ok(device.poll && polled > 0);
  live.close();
  assert.equal(lab.listeners.size, 0);
});
