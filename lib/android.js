import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const pathsFor = (platform) => (platform === 'win32' ? win32 : posix);

// Where the SDK and a JDK usually land, so doctor works without PATH changes.
export function sdkCandidates(env = process.env, platform = process.platform, home = homedir()) {
  const { join } = pathsFor(platform);
  const list = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT];
  if (platform === 'darwin')
    list.push(
      join(home, 'Library', 'Android', 'sdk'),
      '/opt/homebrew/share/android-commandlinetools',
      '/usr/local/share/android-commandlinetools',
    );
  else if (platform === 'win32') list.push(join(env.LOCALAPPDATA || home, 'Android', 'Sdk'));
  else list.push(join(home, 'Android', 'Sdk'), '/opt/android-sdk', '/usr/lib/android-sdk');
  return [...new Set(list.filter(Boolean))];
}

export function jdkCandidates(env = process.env, platform = process.platform) {
  const { join } = pathsFor(platform);
  const list = [env.JAVA_HOME];
  if (platform === 'darwin')
    list.push(
      '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
      '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
      '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
      '/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home',
      '/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    );
  else if (platform === 'win32')
    list.push(join(env.ProgramFiles || 'C:\\Program Files', 'Android', 'Android Studio', 'jbr'));
  else list.push('/opt/android-studio/jbr', '/usr/lib/jvm/default-java');
  return [...new Set(list.filter(Boolean))];
}

const exe = (platform, name) =>
  platform === 'win32' ? name + (/manager$/.test(name) ? '.bat' : '.exe') : name;

// Pure: reports what exists. exists() is injectable for tests.
export function locate({
  env = process.env,
  platform = process.platform,
  home = homedir(),
  exists = existsSync,
  version = javaVersion,
  macJavaHome = () => {
    try {
      return execFileSync('/usr/libexec/java_home', { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
    } catch {}
  },
} = {}) {
  const { join, dirname } = pathsFor(platform);
  const tool = (root, ...parts) => {
    const file = join(root, ...parts);
    return exists(file) ? file : undefined;
  };
  let sdk;
  const found = {};
  for (const root of sdkCandidates(env, platform, home)) {
    if (!exists(root)) continue;
    sdk ??= root;
    found.adb ??= tool(root, 'platform-tools', exe(platform, 'adb'));
    found.emulator ??= tool(root, 'emulator', exe(platform, 'emulator'));
    for (const dir of [['cmdline-tools', 'latest', 'bin'], ['bin'], ['tools', 'bin']]) {
      found.sdkmanager ??= tool(root, ...dir, exe(platform, 'sdkmanager'));
      found.avdmanager ??= tool(root, ...dir, exe(platform, 'avdmanager'));
    }
  }
  // Homebrew's cask installs command-line tools without platform-tools; use that root as the SDK.
  if (found.sdkmanager && !found.adb) sdk = sdkRootFor(found.sdkmanager, dirname);
  // Gradle for current Android builds runs on JDK 17 to 24. A newer default JDK fails with
  // "Unsupported class file major version", so skip it and report it instead.
  const homes = jdkCandidates(env, platform).filter((d) => exists(join(d, 'bin', exe(platform, 'java'))));
  if (platform === 'darwin') {
    const mac = macJavaHome();
    if (mac) homes.push(mac);
  }
  let jdk, unsupportedJdk;
  for (const home of homes) {
    const v = version(home);
    if (v == null || (v >= 17 && v <= 24)) {
      jdk = home;
      break;
    }
    unsupportedJdk ??= home + ' (Java ' + v + ')';
  }
  return { sdk, jdk, ...(jdk ? {} : unsupportedJdk ? { unsupportedJdk } : {}), ...found };
}

export function javaVersion(home, read = (f) => readFileSync(f, 'utf8')) {
  try {
    const m = /JAVA_VERSION="(?:1\.)?(\d+)/.exec(read(join(home, 'release')));
    return m ? Number(m[1]) : undefined;
  } catch {}
}

function sdkRootFor(sdkmanager, dirname) {
  const bin = dirname(sdkmanager);
  return /cmdline-tools[\\/]latest[\\/]bin$/.test(bin) ? dirname(dirname(dirname(bin))) : dirname(bin);
}

export function systemImage(arch = process.arch) {
  return 'system-images;android-35;google_apis;' + (arch === 'arm64' ? 'arm64-v8a' : 'x86_64');
}

// Exact, ordered commands for what is missing. Empty when ready.
export function installSteps(found, platform = process.platform, arch = process.arch) {
  if (found.adb && found.emulator && found.jdk) return [];
  const steps = [];
  const image = systemImage(arch);
  const brew = platform === 'darwin';
  if (!found.jdk)
    steps.push(
      brew
        ? 'brew install openjdk@21 && export JAVA_HOME="$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home"'
        : platform === 'win32'
          ? 'winget install EclipseAdoptium.Temurin.21.JDK'
          : 'sudo apt-get install openjdk-21-jdk-headless',
    );
  if (found.adb && found.emulator) return steps;
  if (!found.sdkmanager)
    steps.push(
      brew
        ? 'brew install --cask android-commandlinetools'
        : 'Download "Command line tools only" from https://developer.android.com/studio#command-tools and unzip it to ' +
            (platform === 'win32' ? '%LOCALAPPDATA%\\Android\\Sdk' : '~/Android/Sdk') +
            '/cmdline-tools/latest',
    );
  const sdk =
    found.sdk ||
    (brew
      ? '/opt/homebrew/share/android-commandlinetools'
      : platform === 'win32'
        ? '%LOCALAPPDATA%\\Android\\Sdk'
        : '~/Android/Sdk');
  const manager = found.sdkmanager ? JSON.stringify(found.sdkmanager) : 'sdkmanager';
  steps.push(
    'yes | ' + manager + ' --sdk_root=' + JSON.stringify(sdk) + ' --licenses',
    manager +
      ' --sdk_root=' +
      JSON.stringify(sdk) +
      ' "platform-tools" "emulator" ' +
      JSON.stringify(image),
    (platform === 'win32' ? 'setx ANDROID_HOME ' : 'export ANDROID_HOME=') + JSON.stringify(sdk),
    'screenlab boot android',
  );
  return steps;
}

export function androidReport(options) {
  const found = locate(options);
  const steps = installSteps(found, options?.platform, options?.arch);
  return { found, steps, ready: !steps.length };
}

// Opt-in installer: runs the doctor steps in order, then boots the Screenlab emulator.
// Downloads several GB. `exec` and `boot` are injectable for tests.
export async function setupAndroid({ exec, boot, log = console.error, report = androidReport } = {}) {
  const first = report();
  let { found } = first;
  const { steps } = first;
  if (!steps.length) {
    log('Android tools ready: ' + found.sdk);
    return boot();
  }
  for (const step of steps) {
    const env = /^(export|setx) ANDROID_HOME[ =](.+)$/.exec(step);
    if (env) {
      process.env.ANDROID_HOME = JSON.parse(env[2]);
      continue;
    }
    if (step === 'screenlab boot android') break;
    if (step.startsWith('Download ')) throw Error(step);
    log('$ ' + step);
    await exec(step);
    // A JDK installed by the first step must reach sdkmanager in the next one.
    ({ found } = report());
    if (found.jdk) process.env.JAVA_HOME ||= found.jdk;
  }
  ({ found } = report());
  if (!found.adb || !found.emulator) throw Error('Android tools still missing. Run screenlab doctor.');
  return boot(found);
}

export function shell(line) {
  return new Promise((resolve, reject) => {
    const win = process.platform === 'win32';
    const child = spawn(win ? 'cmd' : 'sh', win ? ['/c', line] : ['-c', line], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code ? reject(Error('Step failed (' + code + '): ' + line)) : resolve()));
  });
}

// Android twin of capacitor.installLive. Cleartext is a manifest flag fixed at build time, so
// a patched APK cannot reach an HTTP dev server. Instead build the debug APK with a temporary
// Gradle init script that overlays a debug-only manifest and capacitor.config.json from a temp
// folder. Tracked files are never written; only the ignored build output changes.
export async function liveOverlay(input, androidDir) {
  const { devURL } = await import('./capacitor.js');
  const { mkdtemp, mkdir, readFile, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const url = new URL(devURL(input));
  const source = join(androidDir, 'app', 'src', 'main', 'assets', 'capacitor.config.json');
  const config = JSON.parse(
    await readFile(source, 'utf8').catch(() => {
      throw Error('--live-url needs a synced Capacitor Android project. Run npx cap sync android.');
    }),
  );
  config.server = { ...config.server, url: url.href, cleartext: url.protocol === 'http:' };
  const dir = await mkdtemp(join(tmpdir(), 'screenlab-live-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'assets', 'capacitor.config.json'), JSON.stringify(config));
  await writeFile(
    join(dir, 'AndroidManifest.xml'),
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">' +
      '<application android:usesCleartextTraffic="' +
      (url.protocol === 'http:') +
      '"/></manifest>',
  );
  const quote = (p) => JSON.stringify(p.replaceAll('\\', '/'));
  await writeFile(
    join(dir, 'live.gradle'),
    `allprojects {
  plugins.withId('com.android.application') {
    android.sourceSets.debug.manifest.srcFile ${quote(join(dir, 'AndroidManifest.xml'))}
    android.sourceSets.debug.assets.srcDirs += [${quote(join(dir, 'assets'))}]
  }
}
`,
  );
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return { dir, args: ['--init-script', join(dir, 'live.gradle')], port, config };
}
