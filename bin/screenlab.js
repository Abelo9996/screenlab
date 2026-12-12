#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { junit } from '../lib/junit.js';
import { setup, showBrowser } from '../lib/setup.js';
import {
  command as runTool,
  sdkPaths,
  doctor,
  project,
  startWeb,
  boot,
  nativeDev,
} from '../lib/project.js';
import { Native } from '../lib/native.js';
import { Lab, actions, command, explain } from '../lib/lab.js';
import { serve, send } from '../lib/server.js';

async function main() {
  sdkPaths();
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: 'boolean', short: 'V' },
      yes: { type: 'boolean', short: 'y' },
      'max-steps': { type: 'string' },
      'keep-device': { type: 'boolean' },
      'live-url': { type: 'string' },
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
  if (v.version)
    return console.log(
      JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version,
    );
  if (v.help && p[0] === 'send')
    return console.log(`screenlab send '<JSON>' [--port 4179] [--out directory]
Ops: state [refresh], refresh [target], open (flow), act (step, optional replaceRefused revision for a rejected iOS click), scan (scan), replay (repeats side effects).
Evidence: screen filters details. detail = full | tree | image | summary. Use --out to save images.
frame = {"format":"jpeg","width":400} sets image pixels. AXe tap coordinates remain in points.
Actions: ${actions.join(', ')}. Use step.target to scope actions.
screenlab send '{"op":"state","refresh":true,"detail":"tree","screen":"ios"}'
screenlab send '{"op":"refresh","target":"ios","detail":"image"}' --out frames
screenlab send '{"op":"refresh","target":"ios","detail":"image","frame":{"format":"jpeg","width":400}}' --out frames
screenlab send '{"op":"act","step":{"action":"tap","text":"Continue"}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"tap","x":120,"y":210}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"type","value":"Ada"}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"swipe","x":180,"y":600,"endX":180,"endY":200,"ms":350}}'
AXe uses points. Divide screenshot pixels by card.scale. See docs/AGENTS.md for action fields.`);
  if (v.help && p[0] === 'dev')
    return console.log(`screenlab dev [web|ios|android] [--port 4179] [--headless] [--max-steps 60]
Run from the project root. Use --app ID for an installed app or --install PATH for a Simulator .app or APK.
iOS: --scheme NAME, --preview (view only), --live-url http://127.0.0.1:5173 (temporary Capacitor build).
Android: --live-url http://127.0.0.1:5173 builds a debug APK with a temporary config overlay and forwards the port.
screenlab stop [--port 4179] [--keep-device] closes the lab and shuts down a simulator it booted.`);
  if (v.help) {
    console.log(`screenlab [URL] [--port 4179] [--engine chromium|firefox|webkit]
screenlab --version
screenlab stop [--port 4179] [--keep-device]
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
screenlab setup android [--yes]   install SDK tools and an emulator image (opt-in, several GB)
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
                k.padEnd(13) +
                (k === 'androidSetup'
                  ? '\n  ' + value.join('\n  ')
                  : Array.isArray(value)
                    ? value.join(' ')
                    : (value ?? 'Unknown')),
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
  if (p[0] === 'setup' && p[1] === 'android') {
    if (!v.yes) {
      const { androidReport } = await import('../lib/android.js');
      const { steps } = androidReport();
      console.log(
        steps.length
          ? 'Downloads several GB. Run again with --yes to execute:\n  ' + steps.join('\n  ')
          : 'Android tools ready. Run screenlab boot android.',
      );
      return;
    }
    const { setupAndroid, shell } = await import('../lib/android.js');
    const id = await setupAndroid({
      exec: shell,
      boot: (found) => {
        if (found) sdkPaths(found);
        return boot('android');
      },
    });
    console.log(id);
    return;
  }
  if (p[0] === 'setup') {
    const options = setup(port);
    if (p[1] && !['claude', 'codex', 'json'].includes(p[1]))
      throw Error('Choose claude, codex, json or android');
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
        c.file = join(dir, c.id + (c.imageType === 'image/jpeg' ? '.jpg' : '.png'));
        await writeFile(c.file, Buffer.from(c.image, 'base64'), { mode: 0o600 });
      }
      if (c.error || c.refreshError) console.error(c.id + ': ' + (c.refreshError || c.error));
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
  if (p[0] === 'stop') {
    await send(port, { op: 'stop', keepDevice: v['keep-device'] });
    console.log('Screenlab stopped');
    return;
  }
  if (p[0] === 'send') {
    if (!p[1]) throw Error('Provide a JSON command. See screenlab send --help.');
    const input = command.parse(JSON.parse(p[1]));
    const start = performance.now();
    const result = await send(port, input);
    result.roundTripMs = Math.round(performance.now() - start);
    return report(result);
  }
  v.maxSteps = Number(v['max-steps'] ?? 60);
  if (!Number.isInteger(v.maxSteps) || v.maxSteps < 1 || v.maxSteps > 1000)
    throw Error('Choose --max-steps from 1 to 1000');
  const batch = p[0] === 'run';
  let dev, nativePlatform, owned, opening, closing, handle;
  if (p[0] === 'dev') {
    const platform = p[1] || { Xcode: 'ios', Android: 'android' }[project().framework] || 'web';
    if (!['web', 'android', 'ios'].includes(platform)) throw Error('Choose web, android or ios');
    if (v['live-url'] && platform === 'web') throw Error('Use dev ios or dev android for --live-url');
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
      nativePlatform = platform;
      p.length = 1;
    }
    p[0] = 'ui';
  }
  const url = p[batch || p[0] === 'ui' ? 1 : 0];
  const lab = new Lab({ ...v, progress: batch ? undefined : (msg) => console.error(msg) });
  async function stop(keepDevice = false) {
    if (closing) return closing;
    closing = (async () => {
      handle?.server.close();
      dev?.stop();
      await opening?.catch(() => {});
      dev?.stop();
      while (lab.busy || lab.refreshing) await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        await lab.close();
      } finally {
        if (owned && !keepDevice)
          await (/^emulator-\d+$/.test(owned)
            ? runTool('adb', ['-s', owned, 'emu', 'kill'])
            : runTool('xcrun', ['simctl', 'shutdown', owned]));
      }
    })();
    return closing;
  }
  async function start() {
    if (nativePlatform) {
      lab.busy = true;
      try {
        const target = await nativeDev(nativePlatform, {
          ...v,
          progress: (m) => lab.setPhase(m),
          onBoot: (id) => (owned = id),
        });
        if (closing) return;
        const framework = project().framework;
        if (!v.install && !v.app && ['React Native', 'Expo'].includes(framework)) {
          dev = startWeb(
            ['npx', '--no-install', framework === 'Expo' ? 'expo' : 'react-native', 'start'],
            true,
          );
          dev.url.catch((e) => console.error(e.message));
        }

        lab.busy = false;
        const device = new Native(target);
        if (device.axe && (v['live-url'] || framework === 'Capacitor')) device.hybrid = true;
        lab.native = [device];
        return await lab.run({ op: 'open', flow });
      } finally {
        lab.busy = false;
      }
    }
    return lab.run({ op: 'open', flow });
  }
  const flow = v.journey ? JSON.parse(await readFile(v.journey, 'utf8')) : {};
  if (url) flow.url = url;
  try {
    if (batch) await lab.run({ op: 'open', flow });
    if (batch) {
      await report(lab.state());
      await lab.close();
      return;
    }

    try {
      handle = await serve(lab, port, stop);
    } catch (e) {
      if (
        e.code === 'EADDRINUSE' &&
        (nativePlatform || url || v.native || v.journey) &&
        p[0] === 'ui' &&
        !process.argv.slice(2).some((a) => a.startsWith('--port'))
      ) {
        handle = await serve(lab, 0, stop);
      } else {
        if (
          e.code !== 'EADDRINUSE' ||
          p[0] !== 'ui' ||
          nativePlatform ||
          url ||
          v.journey ||
          v.native?.length
        )
          throw e;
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

    const signal = () =>
      stop().catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      });
    process.once('SIGINT', signal);
    process.once('SIGTERM', signal);
    if (nativePlatform || url || v.journey || v.native?.length) {
      opening = start();
      await opening;
    }
  } catch (e) {
    await stop();
    throw e;
  }
}
main().catch((e) => {
  console.error(explain(e).replace(/\s+/g, ' '));
  process.exitCode = 1;
});
