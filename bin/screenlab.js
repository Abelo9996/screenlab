#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Lab } from '../lib/lab.js';
import { serve, send } from '../lib/server.js';

async function main() {
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      watch: { type: 'boolean' },
      target: { type: 'string' },
      color: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      port: { type: 'string', default: '4179' },
      engine: { type: 'string', default: 'chromium' },
      native: { type: 'string', multiple: true },
      journey: { type: 'string' },
      out: { type: 'string' },
      strict: { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(`screenlab [URL] [--port 4179] [--engine chromium|firefox|webkit]
screenlab devices [--json]
screenlab run [URL] [--journey file.json] [--out directory] [--strict]
screenlab send '{"op":"state"}' [--out directory]
screenlab view [--watch] [--target phone] [--color] [--port 4179]
screenlab ui [URL]
screenlab mcp [--port 4179]
Add --native ios:UDID:bundle.id or --native android:SERIAL:package.name to serve or run.`);
    return;
  }
  if (p[0] === 'devices') {
    const { discover, describe } = await import('../lib/devices.js');
    const report = await discover();
    console.log(v.json ? JSON.stringify(report, null, 2) : describe(report));
    return;
  }
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  if (p[0] === 'view')
    return (await import('../lib/terminal.js')).view({
      port,
      target: v.target,
      json: { type: 'boolean' },
      watch: v.watch,
      color: v.color ?? (!!process.stdout.isTTY && !('NO_COLOR' in process.env)),
    });
  if (p[0] === 'mcp') return (await import('../lib/mcp.js')).connect(port);
  async function report(state) {
    const dir = v.out;
    if (dir) await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const c of state.cards) {
      if (dir && c.image) {
        if (!/^[a-z][a-z0-9_-]{0,24}$/.test(c.id)) throw Error('Bad capture name');
        c.file = join(dir, c.id + '.png');
        await writeFile(c.file, Buffer.from(c.image, 'base64'), { mode: 0o600 });
      }
      delete c.image;
    }
    const json = JSON.stringify(state, null, 2);
    if (dir) {
      await writeFile(join(dir, 'report.json'), json, { mode: 0o600 });
      if (state.flow)
        await writeFile(join(dir, 'journey.json'), JSON.stringify(state.flow, null, 2), { mode: 0o600 });
    }
    console.log(json);
    if (state.cards.some((c) => c.error) || state.history.some((h) => h.events.some((e) => e.error)))
      process.exitCode = 1;
    else if (
      v.strict &&
      (state.history.some((h) => h.events.some((e) => e.overflow > 1)) ||
        state.scan?.measurements.some((m) => m.excess > 1))
    )
      process.exitCode = 2;
  }
  if (p[0] === 'send') return report(await send(port, JSON.parse(p[1])));
  const batch = p[0] === 'run';
  const url = p[batch || p[0] === 'ui' ? 1 : 0];
  const lab = new Lab(v);
  const flow = v.journey ? JSON.parse(await readFile(v.journey, 'utf8')) : {};
  if (url) flow.url = url;
  try {
    if (batch || url || v.journey || v.native?.length) await lab.run({ op: 'open', flow });
    if (batch) {
      await report(lab.state());
      await lab.close();
      return;
    }
    const handle = await serve(lab, port);
    console.log('Screenlab  ' + handle.url);
    async function stop() {
      handle.server.close();
      await lab.close();
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (e) {
    await lab.close();
    throw e;
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
