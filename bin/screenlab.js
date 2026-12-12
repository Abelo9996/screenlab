#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { junit } from '../lib/junit.js';
import { setup, showBrowser } from '../lib/setup.js';
import { sdkPaths, doctor, project, startWeb, boot, nativeDev } from '../lib/project.js';
import { Lab } from '../lib/lab.js';
import { serve, send } from '../lib/server.js';

async function main() {
  sdkPaths();
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    options: {
      app: { type: 'string' },
      install: { type: 'string' },
      preview: { type: 'boolean' },
      headless: { type: 'boolean' },
      fix: { type: 'boolean' },
      scheme: { type: 'string' },
      json: { type: 'boolean' },
      start: { type: 'boolean' },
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
screenlab doctor [--json]
screenlab agent claude|codex [--fix] [--port 4179]
screenlab dev [web|ios|android] [--app ID] [--install PATH] [--preview] [--headless]
screenlab boot ios|android
screenlab devices [--json]
screenlab run [URL] [--journey file.json] [--out directory] [--strict]
screenlab send '{"op":"state"}' [--out directory]
screenlab view [--watch] [--target phone] [--color] [--port 4179]
screenlab ui [URL]
screenlab setup [claude|codex|json] [--port 4179]
screenlab mcp [--start] [--port 4179]
Add --native ios-axe:UDID:bundle.id (interactive), --native ios-preview:UDID:bundle.id (view only), --native ios:UDID:bundle.id or --native android:SERIAL:package.name to serve or run.`);
    return;
  }
  if (p[0] === 'doctor') {
    const report = await doctor();
    console.log(
      v.json
        ? JSON.stringify(report, null, 2)
        : Object.entries(report)
            .map(
              ([k, value]) =>
                k.padEnd(12) + (Array.isArray(value) ? value.join(' ') : (value ?? 'Unknown')),
            )
            .join('\n'),
    );
    return;
  }
  if (p[0] === 'boot') {
    console.log(await boot(p[1]));
    return;
  }
  if (!p.length && !v.native && !v.journey) p.push('ui');
  if (p[0] === 'devices') {
    const { discover, describe } = await import('../lib/devices.js');
    const report = await discover();
    console.log(v.json ? JSON.stringify(report, null, 2) : describe(report));
    return;
  }
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  if (p[0] === 'agent') return (await import('../lib/agent.js')).agent(p[1], v.fix, port);
  if (p[0] === 'setup') {
    const options = setup(port);
    if (p[1] && !['claude', 'codex', 'json'].includes(p[1])) throw Error('Choose claude, codex or json');
    console.log(p[1] ? options[p[1]] : options.claude + '\n' + options.codex);
    return;
  }
  if (p[0] === 'view')
    return (await import('../lib/terminal.js')).view({
      port,
      target: v.target,
      watch: v.watch,
      color: v.color ?? (!!process.stdout.isTTY && !('NO_COLOR' in process.env)),
    });
  if (p[0] === 'mcp') return (await import('../lib/mcp.js')).connect(port, v.start);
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
      await writeFile(join(dir, 'junit.xml'), junit(state, v.strict), { mode: 0o600 });
      await writeFile(join(dir, 'report.json'), json, { mode: 0o600 });
      if (state.flow)
        await writeFile(join(dir, 'journey.json'), JSON.stringify(state.flow, null, 2), { mode: 0o600 });
    }
    console.log(json);
    if (
      state.cards.some((c) => c.error || c.refreshError) ||
      state.history.some((h) => h.events.some((e) => e.error))
    )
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
  let dev;
  if (p[0] === 'dev') {
    const platform = p[1] || { Xcode: 'ios', Android: 'android' }[project().framework] || 'web';
    if (!['web', 'android', 'ios'].includes(platform)) throw Error('Choose web, android or ios');
    if (platform === 'web') {
      dev = startWeb(project().web);
      const stop = () => {
        dev.stop();
        process.exit(0);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try {
        p[1] = await dev.url;
      } catch (e) {
        dev.stop();
        throw e;
      }
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    } else {
      console.log('Preparing a dedicated ' + platform + ' device…');
      v.native = [await nativeDev(platform, v)];
      const framework = project().framework;
      if (!v.install && !v.app && ['React Native', 'Expo'].includes(framework)) {
        dev = startWeb(
          ['npx', '--no-install', framework === 'Expo' ? 'expo' : 'react-native', 'start'],
          true,
        );
        dev.url.catch((e) => console.error(e.message));
      }
      p.length = 1;
    }
    p[0] = 'ui';
  }
  const url = p[batch || p[0] === 'ui' ? 1 : 0];
  const lab = new Lab(v);
  const flow = v.journey ? JSON.parse(await readFile(v.journey, 'utf8')) : {};
  if (url) flow.url = url;
  try {
    if (batch) await lab.run({ op: 'open', flow });
    if (batch) {
      await report(lab.state());
      await lab.close();
      return;
    }
    let handle;
    try {
      handle = await serve(lab, port);
    } catch (e) {
      if (
        e.code === 'EADDRINUSE' &&
        (url || v.native || v.journey) &&
        p[0] === 'ui' &&
        !process.argv.slice(2).some((a) => a.startsWith('--port'))
      ) {
        handle = await serve(lab, 0);
      } else {
        if (e.code !== 'EADDRINUSE' || p[0] !== 'ui' || url || v.journey || v.native?.length) throw e;
        if ((await send(port, { op: 'poll' })).service !== 'screenlab') throw e;
        const existing = 'http://127.0.0.1:' + port;
        console.log('Screenlab  ' + existing);
        if (!v.headless) showBrowser(existing);
        return;
      }
    }
    if (p[0] === 'ui' && !v.headless) showBrowser(handle.url);
    console.log('Screenlab  ' + handle.url);
    const assigned = new URL(handle.url).port;
    if (assigned !== '4179')
      console.log('Use --port ' + assigned + ' with screenlab agent, view or send.');
    async function stop() {
      dev?.stop();
      handle.server.close();
      await lab.close();
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (url || v.journey || v.native?.length) {
      try {
        await lab.run({ op: 'open', flow });
      } catch (e) {
        handle.server.close();
        throw e;
      }
    }
  } catch (e) {
    dev?.stop();
    await lab.close();
    throw e;
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
