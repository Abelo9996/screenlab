import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { setup, checkMcp } from '../lib/setup.js';
import { send } from '../lib/server.js';

test('setup preserves spaces and quotes in local installation paths', () => {
  const cfg = setup(6655, 'darwin', '/bin/node', "/project's lab/index.js");
  assert.ok(cfg.claude.includes("'\\''"));
  assert.match(cfg.codex, /codex mcp add screenlab --/);
  assert.deepEqual(JSON.parse(cfg.json).mcpServers.screenlab.args, [
    "/project's lab/index.js",
    'mcp',
    '--start',
    '--port',
    '6655',
  ]);
  assert.ok(setup(6655, 'win32', 'node', "app's").claude.includes("'app''s'"));
});

test('the first MCP call owns a lab, other clients can attach without shutting it down', async (t) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const config = JSON.parse(setup(port).json).mcpServers.screenlab;
  async function connect() {
    const client = new Client({ name: 'tester', version: '1' });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport(config));
    return client;
  }
  const owner = await connect();
  assert.equal((await owner.listTools()).tools.length, 9);
  await assert.rejects(send(port, { op: 'poll' }));
  const state = async (c) => {
    const r = await c.callTool({ name: 'screenlab_state', arguments: { detail: 'summary' } });
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const first = await state(owner);
  assert.equal(first.workspace, 'http://127.0.0.1:' + port);
  assert.equal((await send(port, { op: 'poll' })).lastTool.op, 'state');
  const status = await checkMcp(port);
  assert.equal(status.lastMcpCall.op, 'state');
  assert.ok(status.tools.includes('screenlab_pause'));
  assert.ok(status.tools.includes('screenlab_recover') && status.tools.includes('screenlab_rect'));
  const guest = await connect();
  assert.equal((await state(guest)).workspace, first.workspace);
  await guest.close();
  assert.equal((await send(port, { op: 'poll' })).service, 'screenlab');
  await owner.close();
  await assert.rejects(send(port, { op: 'poll' }));
});
