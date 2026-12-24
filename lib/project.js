import { graphicsMode, inventory, iphones, androidIdentity, exclusiveBoot } from './ownership.js';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, delimiter, resolve, dirname } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { buildApp, apkId } from './build.js';
import { devURL, installLive } from './capacitor.js';
import { axe } from './ios.js';
import { locate, androidReport, sdkCandidates, liveOverlay } from './android.js';

export function project(root = process.cwd()) {
  const has = (f) => existsSync(join(root, f));
  function json(f) {
    try {
      return JSON.parse(readFileSync(join(root, f), 'utf8'));
    } catch {
      return {};
    }
  }
  const pkg = json('package.json') || {},
    expo = json('app.json')?.expo;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const files = readdirSync(root);
  const flutter =
    has('pubspec.yaml') && /flutter\s*:/.test(readFileSync(join(root, 'pubspec.yaml'), 'utf8'));
  const capacitor = files.find((n) => /^capacitor\.config\.(ts|js|json|mjs|cjs)$/.test(n));
  const appId =
    capacitor &&
    (capacitor.endsWith('.json')
      ? json(capacitor)?.appId
      : readFileSync(join(root, capacitor), 'utf8').match(
          /(?:^|[{,\n])\s*['"]?appId['"]?\s*:\s*['"]([\w.-]+)['"]/m,
        )?.[1]);
  const framework = capacitor
    ? 'Capacitor'
    : deps.expo
      ? 'Expo'
      : deps['react-native']
        ? 'React Native'
        : flutter
          ? 'Flutter'
          : deps.next
            ? 'Next.js'
            : deps.vite
              ? 'Vite'
              : deps['react-scripts']
                ? 'React'
                : has('app/build.gradle') || has('app/build.gradle.kts')
                  ? 'Android'
                  : files.some((n) => /\.(xcworkspace|xcodeproj)$/.test(n))
                    ? 'Xcode'
                    : pkg.scripts
                      ? 'Node'
                      : null;
  const script = ['dev', 'web', 'start'].find(
    (key) => typeof pkg.scripts?.[key] === 'string' && !/^(pre|post)/.test(key),
  );
  const web =
    pkg.name === 'screenlab' && has('bin/screenlab.js')
      ? null
      : framework === 'Expo'
        ? ['npx', '--no-install', 'expo', 'start', '--web']
        : flutter
          ? ['flutter', 'run', '-d', 'web-server']
          : script && framework !== 'React Native'
            ? ['npm', 'run', script]
            : null;
  if (capacitor)
    return {
      framework,
      web,
      ios: appId,
      android: appId,
      build: 'Build web assets, then npx cap sync ios && screenlab dev ios (or substitute android)',
    };
  return { framework, web, ios: expo?.ios?.bundleIdentifier, android: expo?.android?.package };
}
export function sdkPaths(found = locate()) {
  const add = [];
  if (found.sdk) {
    process.env.ANDROID_HOME ||= found.sdk;
    add.push(
      ...['platform-tools', 'emulator', 'cmdline-tools/latest/bin'].map((d) => join(found.sdk, d)),
    );
  }
  for (const tool of [found.adb, found.emulator, found.sdkmanager]) if (tool) add.push(dirname(tool));
  if (found.jdk) {
    process.env.JAVA_HOME ||= found.jdk;
    add.push(join(found.jdk, 'bin'));
  }
  // Called more than once (CLI start, embedded terminal host), so keep PATH free of repeats.
  if (add.length)
    process.env.PATH = [...new Set([...(process.env.PATH ?? '').split(delimiter), ...add])].join(
      delimiter,
    );
}
const exec = promisify(execFile);
export async function command(file, args, opts = {}) {
  const result = exec(file, args, { timeout: 300000, maxBuffer: 4 * 1024 * 1024, ...opts });
  result.child.stdin?.on('error', () => {});
  result.child.stdin?.end(file === 'avdmanager' ? 'no\n' : '');
  const { stdout } = await result;
  return stdout.trim();
}
export async function doctor() {
  const details = {
    ...project(),
    node: process.version,
    deviceLoad:
      'Screenlab manages startup. Running both simulators with --allow-multiple can heavily load the host. Use dev web or one native target first. Pause unused Screenlab targets or stop devices to free host resources.',
  };
  for (const [name, get] of Object.entries({
    simulator: () => command('xcrun', ['--find', 'simctl']),
    axe: () => axe('--version'),
    adb: () => command('adb', ['version']),
    emulator: () => command('emulator', ['-list-avds']),
    flutter: () => command('flutter', ['--version']),
  })) {
    try {
      details[name] = (await get()).trim().split('\n')[0] || 'No configured devices';
    } catch {
      details[name] = 'Unavailable';
    }
  }
  const android = androidReport();
  details.androidSdk = android.found.sdk ?? 'Not found in ' + sdkCandidates().join(', ');
  details.jdk =
    android.found.jdk ??
    (android.found.unsupportedJdk
      ? 'Unsupported: ' + android.found.unsupportedJdk + ', need 17 to 24'
      : 'Not found');
  if (!android.ready) details.androidSetup = android.steps.map((s, i) => i + 1 + '. ' + s);
  return details;
}
export function serverURL(text) {
  return stripVTControlCharacters(text)
    .match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{1,5}(?:\/[^\s]*)?/i)?.[0]
    .replace('0.0.0.0', '127.0.0.1');
}
export function startWeb(args, metro = false) {
  if (!args) throw Error('No supported dev script. Start your server and use screenlab ui URL.');
  const [file, ...rest] = args;
  const child = spawn(file, rest, {
    stdio: ['inherit', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });
  const stop = () => {
    if (child.exitCode != null || child.signalCode) return;
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
  };
  const url = new Promise((ok, fail) => {
    const timer = setTimeout(
      () =>
        fail(Error('No loopback URL reported. Start your server separately and pass screenlab ui URL.')),
      120000,
    );
    const finish = (fn, v) => {
      clearTimeout(timer);
      fn(v);
    };
    if (metro) child.once('spawn', () => finish(ok, ''));
    let log = '';
    for (const pipe of [child.stdout, child.stderr])
      pipe.on('data', (buf) => {
        process.stderr.write(buf);
        log = (log + buf.toString()).slice(-4096);
        const u = serverURL(log);
        if (u) finish(ok, u);
      });
    child.once('error', (e) => finish(fail, e));
    child.once('exit', () =>
      finish(fail, Error('Dev server exited. Install project dependencies first.')),
    );
  });
  return { url, stop };
}
export function simulatorPair(list) {
  const runtimes = list.runtimes
    .filter((r) => r.isAvailable && r.identifier.includes('.iOS-'))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  for (const runtime of runtimes) {
    const devices = list.devices[runtime.identifier] || [];
    const found = devices.find((d) => d.name === 'Screenlab' && d.isAvailable);
    if (found) return { id: found.udid, booted: found.state === 'Booted' };
    const type =
      devices.find((d) => d.name.startsWith('iPhone') && d.isAvailable)?.deviceTypeIdentifier ||
      runtime.supportedDeviceTypes?.find((t) => t.name.startsWith('iPhone'))?.identifier;
    if (type) return { type, runtime: runtime.identifier };
  }
  throw Error('Install an iOS runtime with an iPhone device type in Xcode.');
}
export async function boot(platform, run = command, onBoot = () => {}, options = {}) {
  const start = async () => {
    if (!['ios', 'android'].includes(platform)) throw Error('Choose ios or android');
    const mode = platform === 'android' ? graphicsMode(options.graphics) : undefined;
    const { list, existing } = await inventory(platform, run, options);
    if (existing && platform === 'android' && options.graphics)
      throw Error(
        'Android is already running. Stop its owner before changing --graphics. Screenlab will not restart an existing device.',
      );
    const id = existing?.id ?? (await startDevice(platform, run, onBoot, list, mode));
    const info =
      platform === 'ios'
        ? (iphones(list).find((d) => d.id === id) ??
          iphones(JSON.parse(await run('xcrun', ['simctl', 'list', '--json']))).find((d) => d.id === id))
        : await androidIdentity(run, id);
    const { model = 'unknown', os = 'unknown' } = info ?? {};
    options.onDevice?.({ id, model, os, reused: !!existing });
    (options.progress ?? console.error)(
      (existing ? 'Reusing ' : 'Started ') + model + ' · ' + os + ' · ' + id,
    );
    return id;
  };
  return run === command ? exclusiveBoot(start) : start();
}
async function startDevice(platform, run, onBoot, list, mode) {
  if (platform === 'ios') {
    const sim = (...args) => run('xcrun', ['simctl', ...args]);
    const choice = simulatorPair(list);
    const id = choice.id || (await sim('create', 'Screenlab', choice.type, choice.runtime));
    if (!choice.booted) {
      onBoot(id);
      await sim('bootstatus', id, '-b');
    }
    return id;
  }
  if (platform !== 'android') throw Error('Choose ios or android');
  const name = 'Screenlab';
  async function running() {
    for (const [, id] of (await run('adb', ['devices'])).matchAll(/^(emulator-\d+)\s+device\b/gm)) {
      if ((await run('adb', ['-s', id, 'emu', 'avd', 'name'])).split(/\r?\n/)[0] === name) return id;
    }
  }
  let id = await running();
  if (!id) {
    if (!(await run('emulator', ['-list-avds'])).split(/\r?\n/).includes(name)) {
      const root = process.env.ANDROID_HOME;
      if (!root) throw Error('Set ANDROID_HOME or create an AVD named Screenlab.');
      const abi = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
      const dir = join(root, 'system-images');
      const image =
        existsSync(dir) &&
        readdirSync(dir)
          .filter(
            (v) => /^android-\d+$/.test(v) && existsSync(join(dir, v, 'google_apis', abi, 'system.img')),
          )
          .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
      if (!image)
        throw Error('Install a Google APIs ' + abi + ' system image or create an AVD named Screenlab.');
      await run(
        'avdmanager',
        [
          'create',
          'avd',
          '-n',
          name,
          '-k',
          'system-images;' + image + ';google_apis;' + abi,
          '-d',
          'pixel_6',
        ],
        { shell: process.platform === 'win32' },
      );
    }
    const emulator = spawn(
      'emulator',
      [
        '-avd',
        name,
        '-gpu',
        mode,
        '-no-snapshot',
        '-no-window',
        '-no-audio',
        '-cores',
        '2',
        '-no-boot-anim',
      ],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    let failure;
    emulator.once('error', (e) => (failure = e));
    emulator.unref();
    for (let i = 0; i < 120 && !id; i++) {
      await wait(2000);
      if (failure) throw failure;
      id = await running();
    }
    if (id) onBoot(id);
  }
  if (id)
    for (let i = 0; i < 90; i++) {
      if ((await run('adb', ['-s', id, 'shell', 'getprop', 'sys.boot_completed'])) === '1') return id;
      await wait(1500);
    }
  throw Error('Android emulator did not finish starting. Check Device Manager.');
}
export async function nativeDev(platform, options) {
  const info = project();
  const live = options['live-url'];
  if (live) {
    devURL(live);
    if (
      (platform === 'android' && options.install) ||
      (!options.install && (options.app || info.framework !== 'Capacitor'))
    )
      throw Error('Use --live-url from a synced Capacitor project, or supply --install App.app on iOS');
  }
  const progress = options.progress ?? console.error;
  progress(
    platform === 'ios' ? 'Preparing dedicated iOS Simulator…' : 'Preparing dedicated Android Emulator…',
  );
  const id = await boot(platform, command, options.onBoot, options);
  progress(
    'Device ready · ' +
      (options.install
        ? 'installing'
        : options.app
          ? 'connecting'
          : 'building ' + (info.framework || platform)),
  );
  let app = options.app || info[platform];
  const env = { ...process.env, ANDROID_SERIAL: id };
  const build = async (file, args) =>
    command(file, args, {
      env,
      timeout: 900000,
      maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32' && ['npx', 'flutter', 'gradlew.bat'].includes(file),
    });
  if (!options.install && !options.app) console.error('Project type: ' + (info.framework || 'unknown'));
  // Android live builds overlay a debug-only config through a temporary Gradle init script.
  const overlay =
    live && platform === 'android' && !options.install
      ? await liveOverlay(live, resolve('android'))
      : null;
  const gradle = overlay
    ? (file, args) => build(file, /gradlew(\.bat)?$/.test(file) ? [...overlay.args, ...args] : args)
    : build;
  let artifact;
  try {
    artifact =
      options.install ||
      (!options.app && (await buildApp(platform, info.framework, id, options.scheme, gradle)));
  } finally {
    if (overlay) await rm(overlay.dir, { recursive: true, force: true });
  }
  if (artifact) {
    const path = resolve(artifact);
    if (platform === 'ios') {
      progress('Installing Simulator app…');
      const install = (file) => command('xcrun', ['simctl', 'install', id, file]);
      if (live) await installLive(path, live, install);
      else await install(path);
      app =
        options.app ??
        (await command('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(path, 'Info.plist')]));
    } else {
      app ??= await apkId(path, command);
      await command('adb', ['-s', id, 'install', '-r', path]);
      if (live) {
        // 127.0.0.1 inside the emulator now reaches the host's dev server.
        const port = new URL(live).port || (live.startsWith('https:') ? '443' : '80');
        await command('adb', ['-s', id, 'reverse', 'tcp:' + port, 'tcp:' + port]);
      }
      if (info.framework === 'React Native')
        await command('adb', ['-s', id, 'reverse', 'tcp:8081', 'tcp:8081']);
    }
  } else if (!options.app) {
    if (!app)
      throw Error(
        'The dedicated device is running. Install your dev build and pass --app ID or --install path to a simulator .app or Android APK with --app ID.',
      );
    if (info.framework === 'Expo')
      await build('npx', ['--no-install', 'expo', 'run:' + platform, '--device', id, '--no-bundler']);
  }
  if (!app || !/^[a-zA-Z][\w.-]+$/.test(app))
    throw Error('Provide the installed app identifier with --app.');
  let kind = platform;
  if (platform === 'ios') {
    kind = 'ios-preview';
    if (!options.preview)
      try {
        await axe('--version');
        kind = 'ios-axe';
      } catch {
        console.error('AXe unavailable. Using view-only iOS preview.');
      }
  }
  return kind + ':' + id + ':' + app;
}

// List identifiers only after the user chooses an attached simulator or emulator.
export async function installed(platform, device, inventory, run = command) {
  if (
    !['ios', 'android'].includes(platform) ||
    !inventory[platform].devices.some((d) => d.connected && d.id === device)
  )
    throw Error('Select a connected device.');
  const names = new Set();
  if (platform === 'ios') {
    const raw = await run('xcrun', ['simctl', 'listapps', device]);
    for (const m of raw.matchAll(/CFBundleIdentifier\s*=\s*"?([\w.-]+)"?\s*;/g)) names.add(m[1]);
  } else {
    if (!/^emulator-\d+$/.test(device))
      throw Error('App suggestions are limited to emulators. Enter the package manually.');
    const raw = await run('adb', ['-s', device, 'shell', 'pm', 'list', 'packages', '-3']);
    for (const m of raw.matchAll(/^package:([\w.]+)\s*$/gm)) names.add(m[1]);
  }
  return [...names].sort();
}
