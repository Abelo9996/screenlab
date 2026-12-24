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
import { plan, platformOptions, stopDevices } from '../lib/dev.js';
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
      graphics: { type: 'string' },
      'allow-multiple': { type: 'boolean' },
      'keep-device': { type: 'boolean' },
      'shutdown-android': { type: 'boolean' },
      'min-target': { type: 'string' },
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
Ops: pause (target, paused), state [refresh], refresh [target], open (flow, optional relaunch), rect (android target, CSS selector), recover (target, mode drop or retry, revision), act (step, optional replaceRefused revision for a rejected iOS click), scan (scan), replay (repeats side effects).
Evidence: screen filters details. detail = full | tree | image | summary | light. Use --out to save images.
frame = {"format":"jpeg","width":400} sets image pixels. AXe tap coordinates remain in points.
Actions: ${actions.join(', ')}. Use step.target for one screen or "web" for all browser widths.
screenlab send '{"op":"pause","target":"android","paused":true}'
screenlab send '{"op":"act","detail":"light","step":{"action":"tap","target":"ios","unit":"fraction","x":0.5,"y":0.75}}'
screenlab send '{"op":"state","refresh":true,"detail":"tree","screen":"ios"}'
screenlab send '{"op":"refresh","target":"ios","detail":"image"}' --out frames
screenlab send '{"op":"refresh","target":"ios","detail":"image","frame":{"format":"jpeg","width":400}}' --out frames
screenlab send '{"op":"act","step":{"action":"tap","text":"Continue"}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"tap","x":120,"y":210}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"type","value":"Ada"}}'
screenlab send '{"op":"act","step":{"target":"ios","action":"swipe","x":180,"y":600,"endX":180,"endY":200,"ms":350}}'
Screenlab manages device startup. Permission uses text microphone or camera and value grant, deny or reset.
screenlab send '{"op":"act","step":{"target":"android","action":"permission","text":"microphone","value":"deny"}}'
AXe uses points. Divide screenshot pixels by card.scale. See docs/AGENTS.md for action fields.`);
  if (v.help && p[0] === 'dev')
    return console.log(`screenlab dev [web|ios|android] ... [--min-target 44] [--port 4179] [--headless] [--max-steps 60]
Use --journey file.json for custom screens. Connect with screenlab dev web --live-url URL.
Combine with screenlab dev ios android web --allow-multiple --live-url http://127.0.0.1:5173. Screenlab manages startup. One device by default. Use --allow-multiple only on a capable host.
Run from the project root. Use --app ID for an installed app or --install PATH for a Simulator .app or APK.
iOS: --scheme NAME, --preview (view only), --live-url http://127.0.0.1:5173 (temporary Capacitor build).
Android: --graphics host|software|auto selects a renderer on a fresh boot.
Android: --live-url http://127.0.0.1:5173 builds a debug APK with a temporary config overlay and forwards the port.
screenlab stop [--port 4179] [--keep-device | --shutdown-android] closes the lab and shuts down a simulator it booted.`);
  if (v.help) {
    console.log(`screenlab [URL] [--port 4179] [--engine chromium|firefox|webkit]
screenlab --version
screenlab stop [--port 4179] [--keep-device | --shutdown-android]
screenlab doctor [--json]
screenlab agent claude|codex [--fix] [--port 4179]
screenlab dev [web|ios|android] ... [--app ID] [--install PATH] [--preview] [--headless]
screenlab dev ios android web --allow-multiple --live-url URL [--journey file.json] [--max-steps 400]
screenlab dev web --live-url URL
screenlab boot ios|android [--allow-multiple]
Screenlab manages one virtual device by default. Do not boot another simulator.
screenlab devices [--json]
screenlab run [URL] [--journey file.json] [--out directory] [--strict]
screenlab send '{"op":"state"}' [--out directory]
screenlab view [--watch] [--target phone] [--color] [--port 4179]
screenlab ui [URL]
screenlab setup [claude|codex|json] [--port 4179]
screenlab setup android [--yes]   install SDK tools and an emulator image (opt-in, several GB)
screenlab mcp check [--port 4179]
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
    console.log(await boot(p[1], undefined, undefined, v));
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
        return boot('android', undefined, undefined, v);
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
  if (p[0] === 'mcp' && p[1] === 'check') {
    const status = await (await import('../lib/setup.js')).checkMcp(port);
    if (v.json) return console.log(JSON.stringify(status, null, 2));
    console.log('Available over stdio: ' + status.tools.join(', '));
    console.log(status.workspace ? 'Workspace on port ' + port : 'No running workspace on port ' + port);
    console.log(
      status.lastMcpCall
        ? 'Last MCP request to this workspace: ' +
            status.lastMcpCall.op +
            ' at ' +
            new Date(status.lastMcpCall.time).toISOString()
        : 'No MCP request seen. Run screenlab agent claude or screenlab agent codex with an open workspace, or run the command printed by screenlab setup claude and restart the client.',
    );
    return;
  }
  if (p[0] === 'mcp') return (await import('../lib/mcp.js')).connect(port, v.start, v['allow-multiple']);
  async function report(state) {
    const dir = v.out;
    if (dir && state.cards.length && state.cards.every((c) => !c.image))
      console.error('No image in response. Use detail "image" or "full" to export frames.');
    if (dir) await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const c of state.cards) {
      if (dir && c.image) {
        if (!/^[a-z][a-z0-9_-]{0,24}$/.test(c.id)) throw Error('Bad capture name');
        c.file = join(dir, c.id + (c.imageType === 'image/jpeg' ? '.jpg' : '.png'));
        await writeFile(c.file, Buffer.from(c.image, 'base64'), { mode: 0o600 });
      }
      const event = state.operation?.events.find((e) => e.id === c.id);
      const current = !state.operation || event?.error;
      if (c.warning) console.error(c.id + ': ' + c.warning);
      if (event?.changeWarning) console.error(c.id + ': ' + event.changeWarning);
      if (current && (c.error || c.refreshError))
        console.error(c.id + ': ' + (c.refreshError || c.error));
      if (
        current &&
        c.error &&
        !c.captureFailed &&
        !c.launchFailed &&
        state.history?.slice(1).some((h) => h.events.some((e) => e.id === c.id && e.error === c.error))
      )
        console.error(
          'To continue without replay, review the screen and send ' +
            JSON.stringify({ op: 'recover', target: c.id, mode: 'drop', revision: state.revision }) +
            '. Dropping does not undo input.',
        );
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
      state.operation
        ? state.operation.events.some((e) => e.error)
        : state.cards.some((c) => c.error || c.refreshError) ||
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
    if (v['keep-device'] && v['shutdown-android'])
      throw Error('Choose either --keep-device or --shutdown-android');
    const result = await send(port, {
      op: 'stop',
      keepDevice: v['keep-device'],
      shutdownAndroid: v['shutdown-android'],
    });
    for (const note of result.notes ?? []) console.error(note);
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
  const flow = v.journey ? JSON.parse(await readFile(v.journey, 'utf8')) : {};
  let dev, nativePlatform, opening, closing, handle, selectedAndroid;

  if (
    v['min-target'] !== undefined &&
    (!Number.isInteger(Number(v['min-target'])) ||
      Number(v['min-target']) < 1 ||
      Number(v['min-target']) > 256)
  )
    throw Error('Choose --min-target from 1 to 256');
  if (p[0] === 'dev') {
    const platform = p[1] || { Xcode: 'ios', Android: 'android' }[project().framework] || 'web';
    const selection = plan(p.length > 1 ? p.slice(1) : [platform], v);
    nativePlatform = selection.native.length ? selection.native : undefined;
    p.length = 1;
    if (selection.web && v['live-url']) p[1] = v['live-url'];
    else if (selection.web) {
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
      if (nativePlatform && project().framework === 'Capacitor' && !v.app) v['live-url'] = p[1];
    }
    p[0] = 'ui';
  }
  const url = p[batch || p[0] === 'ui' ? 1 : 0];
  const lab = new Lab({ ...v, progress: batch ? undefined : (msg) => console.error(msg) });
  async function stop(keepDevice = false, shutdownAndroid = false) {
    if (closing) return closing;
    closing = (async () => {
      let notes;
      handle?.server.close();
      dev?.stop();
      await opening?.catch(() => {});
      dev?.stop();
      await handle?.end();
      while (lab.busy || lab.refreshing) await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        await lab.close({ managed: false });
      } finally {
        notes = await stopDevices(lab.owned, selectedAndroid, keepDevice, shutdownAndroid, runTool);
      }
      return notes;
    })();
    return closing;
  }
  async function start() {
    if (nativePlatform) {
      lab.busy = true;
      try {
        const targets = [];
        for (const platform of nativePlatform) {
          const target = await nativeDev(platform, {
            ...platformOptions(platform, nativePlatform, v),
            progress: (m) => lab.setPhase(m),
            onBoot: (id) => lab.owned.add(id),
          });
          if (closing) return;
          const device = new Native(target);
          if (platform === 'android') selectedAndroid = device.device;
          if (device.axe && (v['live-url'] || project().framework === 'Capacitor')) device.hybrid = true;
          targets.push(device);
        }
        const framework = project().framework;
        if (!dev && !v.install && !v.app && ['React Native', 'Expo'].includes(framework)) {
          dev = startWeb(
            ['npx', '--no-install', framework === 'Expo' ? 'expo' : 'react-native', 'start'],
            true,
          );
          dev.url.catch((e) => console.error(e.message));
        }

        lab.busy = false;
        lab.native = targets;
        return await lab.run({ op: 'open', flow });
      } finally {
        lab.busy = false;
      }
    }
    return lab.run({ op: 'open', flow });
  }
  if (url) flow.url = url;
  if (v['min-target']) flow.minTarget = Number(v['min-target']);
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
