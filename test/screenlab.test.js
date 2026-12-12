import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Lab } from '../lib/lab.js';
import { Native, driver } from '../lib/native.js';
import { serve } from '../lib/server.js';

test('local API requires the client header and rejects other origins', async (t) => {
  const { url, server } = await serve(new Lab(), 0);
  t.after(() => server.close());
  const post = (headers) => fetch(url + '/api', { method: 'POST', headers, body: '{"op":"state"}' });
  assert.equal((await post({})).status, 404);
  assert.equal((await post({ 'x-screenlab': '1', origin: 'https://example.org' })).status, 403);
  assert.equal((await post({ 'x-screenlab': '1' })).status, 200);
  assert.equal((await fetch(url + '/package.json')).status, 404);
});

test('invalid journeys fail before opening any browser', async () => {
  const lab = new Lab();
  for (const flow of [
    { url: 'file:///tmp/' },
    { url: 'https://example.org', steps: [{ action: 'tap', x: 1, y: 2 }] },
    { url: 'https://example.org', steps: [{ action: 'click', target: 'missing', text: 'X' }] },
  ]) {
    await assert.rejects(lab.run({ op: 'open', flow }));
  }
  assert.equal(lab.browser, undefined);
});

test('device bridge uses explicit targets, isolated sessions and PNG output', async () => {
  assert.match(await driver(['--version']), /0\.22\./);
  assert.throws(() => new Native('android'));
  for (const platform of ['ios', 'android']) {
    const calls = [];
    const native = new Native(platform + ':test-device:org.example.test', async (args) => {
      calls.push(args);
      if (args[0] === 'screenshot')
        await writeFile(
          args[1],
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          ),
        );
      return 'Save';
    });
    await native.open();
    await native.act({ action: 'click', text: 'Save' });
    assert.equal((await native.read()).width, 1);
    await native.close();
    assert.deepEqual(
      calls.map((a) => a[0]),
      ['open', 'press', 'snapshot', 'screenshot', 'close'],
    );
    assert.ok(
      calls.every(
        (a) => a.includes(platform === 'ios' ? '--udid' : '--serial') && a.includes('test-device'),
      ),
    );
  }
});

test('MCP and dashboard share a journey, locate both boundaries, then verify a repair', async (t) => {
  let fixed = false;
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><style>body{margin:0}
      @media(min-width:350px) and (max-width:405px){#receipt{width:${fixed ? '100%' : '520px'}}}</style>
      <button onclick="document.querySelector('main').hidden=false">Show receipt</button>
      <main hidden id="receipt">Ready</main>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const lab = new Lab();
  const { url, server } = await serve(lab, 0);
  const client = new Client({ name: 'integration', version: '1' });
  t.after(async () => {
    await client.close();
    await lab.close();
    server.close();
    site.close();
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['bin/screenlab.js', 'mcp', '--port', new URL(url).port],
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name: 'screenlab_' + name, arguments: args }, undefined, {
      timeout: 120000,
    });
    assert.ok(!result.isError, result.content[0].text.slice(0, 300));
    assert.equal(result.content[2].mimeType, 'image/png');
    return JSON.parse(result.content[0].text);
  };
  assert.equal((await client.listTools()).tools.length, 9);
  const flow = {
    url: 'http://127.0.0.1:' + site.address().port,
    screens: [{ id: 'phone', width: 390, height: 844 }],
  };
  const first = await call('open', { flow });
  assert.match(first.cards[0].tree, /Show receipt/);
  const failure = await client.callTool({
    name: 'screenlab_act',
    arguments: { step: { action: 'expect', text: 'Show receipt', value: 'unsupported' } },
  });
  assert.ok(failure.isError);
  const { revision } = JSON.parse(failure.content[0].text);
  const recovered = await call('recover', { revision, target: 'phone', mode: 'drop' });
  assert.equal(recovered.history.length, 1);
  assert.equal(recovered.recoveries[0].action, 'expect');
  assert.equal(lab.sessions[0].page.url(), first.cards[0].url);
  const compact = await client.callTool({ name: 'screenlab_state', arguments: { detail: 'summary' } });
  assert.equal(compact.content.length, 1);
  assert.equal(JSON.parse(compact.content[0].text).cards[0].tree, undefined);
  const page = await lab.browser.newPage({ viewport: { width: 375, height: 810 } });
  page.setDefaultTimeout(30000);
  await page.goto(url);
  await page.click('#connect');
  await page.waitForSelector('.setup');
  await page.getByRole('button', { name: 'Codex', exact: true }).click();
  assert.match(await page.locator('.copyBox pre').first().textContent(), /codex mcp add screenlab/);
  await page.waitForSelector('#activity:text("Agent")');
  await page.keyboard.press('Escape');
  await page.click('#moreMenu summary');
  await page.click('#brief');
  assert.match(await page.locator('.copyBox pre').textContent(), /Leave the files unchanged/);
  await page.getByText('Fix and verify', { exact: true }).click();
  const task = await page.locator('.copyBox pre').textContent();
  assert.match(task, /screenlab_scan/);
  assert.match(task, /focused source edit/);
  assert.doesNotMatch(task, /127[.]0[.]0[.]1|Show receipt/);
  await page.keyboard.press('Escape');
  await client.callTool({
    name: 'screenlab_act',
    arguments: { step: { action: 'expect', text: 'Show receipt', value: 'unsupported' } },
  });
  await page.locator('.problem summary').click();
  const drop = page.getByRole('button', { name: 'Skip this step on phone' });
  await drop.click();
  await drop.waitFor({ state: 'detached' });
  assert.equal(lab.history.length, 1);
  await page.click('#moreMenu summary');
  await page.click('#pin');
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  const next = await call('act', { step: { action: 'click', text: 'Show receipt' } });
  assert.equal(next.cards[0].metrics.excess, 130);
  await page.waitForSelector('.tag.warn');
  // A hot update inside the target must not re-open the page or re-click the receipt.
  await page.click('#live');
  await lab.sessions[0].page.evaluate(() => {
    document.title = 'Updated live';
    const tiny = document.createElement('button');
    tiny.id = 'tiny';
    tiny.style.cssText = 'width:16px;height:16px;overflow:hidden';
    tiny.textContent = 'Small control';
    document.body.append(tiny);
  });
  await page.waitForFunction(() => document.querySelector('.stage img')?.alt.includes('Updated live'));
  await page.click('#live');
  const fresh = await call('state', { refresh: true, screen: 'phone' });
  assert.equal(fresh.history.length, 2);
  assert.equal(fresh.flow.steps.length, 1);
  assert.equal(fresh.cards[0].metrics.excess, 130);
  assert.ok(fresh.cards[0].metrics.controls.some((c) => c.element === '#tiny'));
  const { scan } = await call('scan', { scan: { target: 'phone', from: 320, to: 440, step: 24 } });
  assert.ok(scan.measurements.some((m) => m.controls.some((c) => c.element === '#tiny')));
  assert.deepEqual(scan.edges, [
    { last: 349, first: 350, overflow: true },
    { last: 405, first: 406, overflow: false },
  ]);
  assert.ok(scan.measurements.some((m) => m.suspects[0]?.selector === '#receipt'));
  fixed = true;
  const after = await call('replay', { confirm: true });
  assert.equal(after.cards[0].metrics.excess, 0);
  assert.deepEqual(after.comparison.after.overflowingWidths, []);
  assert.ok(
    after.comparison.before.screens[0].controlHints > after.comparison.after.screens[0].controlHints,
  );
  assert.ok(after.comparison.before.overflowingWidths.length > 0);
  assert.deepEqual(
    after.scan.measurements.map((m) => m.width),
    scan.measurements.map((m) => m.width),
  );
  assert.equal(after.flow.steps.length, 1);
  await page.waitForSelector('#compare .pair');
  await page.click('#viewLive');
  await page.click('.bar button');
  assert.equal(await page.locator('dialog img').count(), 2);
  assert.equal((await call('state')).revision, after.revision);
});

test('iOS preview remains observable without accepting interactive commands', async (t) => {
  const lab = new Lab({ native: ['ios-preview:sim-1:org.example.demo-app'] });
  t.after(() => lab.close());
  const [preview] = lab.native;
  const calls = [];
  preview.sim = async (...args) => {
    calls.push(args[0]);
    if (args[0] === 'io')
      await writeFile(
        args.at(-1),
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      );
  };
  const {
    cards: [card],
  } = await lab.run({ op: 'open', flow: {} });
  assert.ok(card.preview && card.image && !card.tree);
  await lab.run({ op: 'refresh', target: 'ios' });
  for (const target of [undefined, 'ios'])
    await assert.rejects(
      lab.run({ op: 'act', step: { action: 'click', text: 'Save', target } }),
      /view only/,
    );
  assert.deepEqual(calls, ['launch', 'io', 'io']);
  assert.equal(lab.history.length, 1);
});
