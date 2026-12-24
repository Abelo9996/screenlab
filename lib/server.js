import { explain } from './lab.js';
import { axe } from './ios.js';
import { Workspaces } from './workspaces.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { installed, boot } from './project.js';
import { discover } from './devices.js';
import { targets } from './targets.js';
import { setup } from './setup.js';
import { Chats, folders, insideProjects, listProjects, models } from './chat.js';
import { preview, stopServers } from './preview.js';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ...['app', 'api', 'stage', 'chat', 'tools'].map((name) => ['/' + name + '.js', [name + '.js', 'text/javascript']]),
  ['/style.css', ['style.css', 'text/css']],
]);
export async function serve(lab, port = 4179, onStop) {
  let booting, chats;
  const lastTools = new Map();
  const spaces = new Workspaces(lab, (space) => ({
    service: 'screenlab',
    revision: space.revision,
    busy: !!space.busy,
    phase: space.phase,
    lastTool: lastTools.get(space),
  }));
  const talk = () =>
    (chats ??= new Chats(server.address().port, (message) => spaces.broadcast(message)));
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
        spaces.endStreams();
        const notes = await onStop(input.keepDevice === true, input.shutdownAndroid === true);
        return json({ stopped: true, notes });
      }
      const client = req.headers['x-screenlab-client'];
      const header = req.headers['x-screenlab-project'];
      const root = input.project ?? (header ? decodeURIComponent(header) : undefined);
      delete input.project;
      if (root) {
        await talk().ready;
        if (!insideProjects(root)) throw Error('Unknown project. Start a chat in it first.');
      }
      const lab = spaces.get(root);
      if (input.op === 'live') {
        if (req.headers.origin !== 'http://' + host)
          return json({ error: 'Open the local dashboard to watch' }, 403);
        return spaces.live(root).add(res);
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
            let environment;
            const device = await boot(input.platform, undefined, (id) => lab.owned.add(id), {
              'allow-multiple': lab.allowMultiple,
              onDevice: (d) => (environment = d),
            });
            return json({ device, environment });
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
        const chats = talk();
        await chats.ready;
        const { op, id } = input;
        if (op === 'chats')
          return json({
            projects: await listProjects(chats.list(), spaces.roots()),
            chats: chats.list(),
            models: models(),
          });
        if (op === 'chat.folders') return json({ folders: await folders(input.path) });
        if (op === 'chat.start') return json({ chat: await chats.start(input) });
        if (op === 'chat.view') return json({ chat: chats.view(id, input.since) });
        if (op === 'chat.send') chats.send(id, input.text);
        else if (op === 'chat.answer') chats.answer(id, input.ask, !!input.allow, !!input.always);
        else if (op === 'chat.settings') chats.settings(id, input);
        else if (op === 'chat.rename') chats.rename(id, input.title);
        else if (op === 'chat.remove') return json(await chats.remove(id));
        else if (op === 'chat.stop') chats.stop(id);
        else return json({ error: 'Unknown chat request' }, 400);
        return json({ chat: chats.view(id, input.since) });
      }
      if (input.op === 'preview') {
        await talk().ready;
        if (!insideProjects(input.root)) throw Error('Preview only runs for projects opened in Screenlab');
        const space = spaces.get(input.root);
        if (client === 'mcp') lastTools.set(space, { op: 'preview', time: Date.now() });
        return json(await preview(space, input));
      }
      if (input.op === 'setup') return json(setup(server.address().port));
      if (input.op === 'poll')
        return json(spaces.status(lab));
      if (
        client === 'mcp' &&
        ['open', 'state', 'act', 'recover', 'pause', 'rect', 'scan', 'replay', 'refresh'].includes(
          input.op,
        )
      ) {
        lastTools.set(lab, { op: input.op, time: Date.now() });
        // Two chats may share these screens. Take turns instead of failing.
        for (let i = 0; lab.busy && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
      }
      return json(await lab.run(input, undefined, ['cli', 'mcp'].includes(client)));
    } catch (e) {
      json({ error: explain(e).slice(0, 800) }, 400);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  let ending;
  const end = () => {
    chats?.close();
    stopServers();
    return (ending ??= spaces.close());
  };
  // Open live views would otherwise keep the server from closing.
  const close = server.close.bind(server);
  server.close = (done) => {
    void end();
    return close(done);
  };
  return { url: 'http://127.0.0.1:' + server.address().port, server, end, spaces };
}
export async function send(port, request, client = 'cli', project) {
  const res = await fetch('http://127.0.0.1:' + port + '/api', {
    method: 'POST',
    headers: {
      'x-screenlab-client': client,
      'x-screenlab': '1',
      'content-type': 'application/json',
      ...(project ? { 'x-screenlab-project': encodeURIComponent(project) } : {}),
    },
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
