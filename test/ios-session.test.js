import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { IOSReader } from '../lib/ios-session.js';

function fixture(reply, udid = 'sim') {
  const children = [],
    commands = [];
  const reader = new IOSReader('sim', (_bin, args) => {
    assert.deepEqual(args, ['serve', '--udid', 'sim']);
    const child = new EventEmitter();
    children.push(child);
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {
      child.killed = true;
    };
    const send = (data) => {
      const line = JSON.stringify({ data }) + '\n';
      child.stdout.write(line.slice(0, 3));
      child.stdout.write(line.slice(3));
    };
    queueMicrotask(() => send({ result: { udid, ready: true } }));
    child.stdin.on('data', (bytes) => {
      const command = bytes.toString().trim();
      commands.push(command);
      reply(command, send, child);
    });
    return child;
  });
  return { reader, commands, children };
}
test('one reader handles split messages, fresh WebKit snapshots, frames and clean restart', async () => {
  const { reader, commands, children } = fixture((command, send) => {
    if (command.includes('--web')) send({ capture: { snapshotID: 'current' } });
    else if (command.startsWith('screenshot')) send({ result: { path: 'screen.png' } });
    else send({ result: [{ AXLabel: 'Join' }] });
  });
  assert.equal(JSON.parse(await reader.tree(false))[0].AXLabel, 'Join');
  assert.equal(JSON.parse(await reader.tree(true)).data.capture.snapshotID, 'current');
  assert.equal(await reader.screenshot('new folder/screen.png'), true);
  assert.equal(children.length, 1);
  assert.deepEqual(commands, [
    'describe-ui --minimal-keys',
    'describe-ui --agent --web',
    'screenshot --output "new folder/screen.png"',
  ]);
  reader.close();
  assert.ok(children[0].killed);
  await reader.tree(false);
  assert.equal(children.length, 2);
  reader.close();
});
test('bad handshake, broken pipe and malformed output disable the reader without replay', async () => {
  for (const mode of ['identity', 'exit', 'protocol']) {
    const { reader, commands, children } = fixture(
      (_command, _send, child) => {
        if (mode === 'exit') child.emit('close');
        else child.stdout.write('invalid\n');
      },
      mode === 'identity' ? 'different' : 'sim',
    );
    assert.equal(await reader.tree(false), undefined);
    assert.equal(await reader.screenshot('screen.png'), false);
    assert.equal(commands.length, mode === 'identity' ? 0 : 1);
    assert.ok(children[0].killed);
  }
});
test('a path cannot send a second simulator command', async () => {
  const { reader, children } = fixture(() => assert.fail());
  assert.equal(await reader.screenshot('shot.png\ntap -x 4 -y 4'), false);
  assert.equal(children.length, 0);
});
