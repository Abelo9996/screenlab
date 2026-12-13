import { explain } from './lab.js';
import { axe } from './ios.js';
import { stream } from './stream.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { installed, boot } from './project.js';
import { discover } from './devices.js';
import { targets } from './targets.js';
import { setup } from './setup.js';
import { Chats, listProjects, models } from './chat.js';
import { preview, stopServers } from './preview.js';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
export async function serve(lab, port = 4179, onStop) {
  let lastTool, booting, video, chats;
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (v, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(v));
    };
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return json({ error: 'Local access only' }, 403);
    try {
      if (req.method === 'GET' && assets.has(req.url)) {
        const [file, mime] = assets.get(req.url);
        const content = await readFile(new URL('../ui/' + file, import.meta.url));
        res.setHeader('Content-Type', mime + '; charset=utf-8');
        return res.end(content);
      }
      if (req.url !== '/api' || req.method !== 'POST' || req.headers['x-screenlab'] !== '1')
        return json({ error: 'Route unavailable' }, 404);
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 250000) return json({ error: 'Request too large' }, 413);
      }
      const input = JSON.parse(raw);
      if (input.op === 'stop') {
        if (!onStop || req.headers.origin || req.headers['x-screenlab-client'] !== 'cli')
          return json({ error: 'Stop is available only for standalone CLI workspaces' }, 403);
        video?.();
        const notes = await onStop(input.keepDevice === true, input.shutdownAndroid === true);
        return json({ stopped: true, notes });
      }
      if (input.op === 'stream') {
        if (req.headers.origin !== 'http://' + host)
          return json({ error: 'Open the local dashboard to stream' }, 403);
        const device = lab.sessions.find((d) => d.id === input.target);
        if (!device || lab.busy || lab.paused.has(device.id)) throw Error('Choose an available screen');
        video?.();
        video = await stream(device, res);
        return;
      }
      if (
        input.op === 'apps' ||
        input.op === 'boot' ||
        input.op === 'devices' ||
        input.op === 'launch'
      ) {
        if (req.headers.origin !== 'http://' + host)
          return json({ error: 'Open the local dashboard to manage devices' }, 403);
        if (input.op === 'apps')
          return json(await installed(input.platform, input.device, await discover()));
        if (input.op === 'boot') {
          if (booting) throw Error('Already starting a device');
          booting = true;
          try {
            return json({ device: await boot(input.platform) });
          } finally {
            booting = false;
          }
        }
        if (input.op === 'devices') {
          const report = await discover();
          if (process.platform === 'darwin')
            report.ios.axe = await axe('--version').then(
              () => true,
              () => false,
            );
          return json(report);
        }
        const native = await targets(input.native);
        return json(await lab.run({ op: 'open', flow: input.flow }, native));
      }
      if (typeof input.op === 'string' && input.op.startsWith('chat')) {
        if (req.headers.origin !== 'http://' + host)
          return json({ error: 'Open the local dashboard to chat' }, 403);
        chats ??= new Chats(server.address().port);
        if (input.op === 'chats')
          return json({ projects: await listProjects(), models: models(), chat: chats.view(input.id) });
        if (input.op === 'chat.start') return json({ chat: await chats.start(input) });
        if (input.op === 'chat.send') return json({ chat: chats.send(input.id, input.text) });
        if (input.op === 'chat.answer')
          return json({ chat: chats.answer(input.id, input.ask, !!input.allow, !!input.always) });
        if (input.op === 'chat.settings') return json({ chat: chats.settings(input.id, input) });
        if (input.op === 'chat.stop') return json({ chat: chats.stop(input.id) });
        if (input.op === 'chat.view') return json({ chat: chats.view(input.id) });
        return json({ error: 'Unknown chat request' }, 400);
      }
      if (input.op === 'preview') {
        if (req.headers['x-screenlab-client'] === 'mcp') lastTool = { op: 'preview', time: Date.now() };
        return json(await preview(lab, input));
      }
      if (input.op === 'watch') {
        const result = await lab.run({ op: 'refresh', target: input.target });
        return json({ revision: result.revision, busy: result.busy });
      }
      if (input.op === 'setup') return json(setup(server.address().port));
      if (input.op === 'poll')
        return json({
          service: 'screenlab',
          revision: lab.revision,
          busy: !!lab.busy,
          phase: lab.phase,
          lastTool,
          chatRevision: chats?.revision ?? 0,
        });
      if (
        req.headers['x-screenlab-client'] === 'mcp' &&
        ['open', 'state', 'act', 'recover', 'pause', 'rect', 'scan', 'replay', 'refresh'].includes(
          input.op,
        )
      )
        lastTool = { op: input.op, time: Date.now() };
      return json(
        await lab.run(input, undefined, ['cli', 'mcp'].includes(req.headers['x-screenlab-client'])),
      );
    } catch (e) {
      json({ error: explain(e).slice(0, 800) }, 400);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  server.once('close', () => {
    chats?.close();
    stopServers();
  });
  return { url: 'http://127.0.0.1:' + server.address().port, server };
}
export async function send(port, request, client = 'cli') {
  const res = await fetch('http://127.0.0.1:' + port + '/api', {
    method: 'POST',
    headers: { 'x-screenlab-client': client, 'x-screenlab': '1', 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(300000),
  }).catch((e) => {
    if (e.cause?.code === 'ECONNREFUSED')
      throw Error(
        'No Screenlab server on port ' +
          port +
          '. Run screenlab ui or screenlab dev ios --port ' +
          port +
          ' first.',
        { cause: e.cause },
      );
    throw e;
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result;
}
