import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { resolve, join, basename } from 'node:path';

export function single(folder, pattern, hint) {
  const matches = existsSync(folder) ? readdirSync(folder).filter((n) => pattern.test(n)) : [];
  if (matches.length !== 1)
    throw Error('Expected one ' + hint + '. Supply a build with --install or an installed --app.');
  return join(folder, matches[0]);
}

export async function buildApp(platform, framework, id, scheme, run) {
  const ios = platform === 'ios';
  const flutter = framework === 'Flutter';
  const capacitor = framework === 'Capacitor';
  const rn = framework === 'React Native' || capacitor;
  if (flutter) {
    await run('flutter', ['build', ios ? 'ios' : 'apk', '--debug', ...(ios ? ['--simulator'] : [])]);
    return ios
      ? single('build/ios/iphonesimulator', /\.app$/, 'Flutter app')
      : resolve('build/app/outputs/flutter-apk/app-debug.apk');
  }
  if (ios && (framework === 'Xcode' || rn)) {
    const dir = capacitor ? 'ios/App' : rn ? 'ios' : '.';
    if (!existsSync(dir)) throw Error('Missing iOS project. Run npx cap add ios and npx cap sync ios.');
    const workspace = readdirSync(dir).some((n) => n.endsWith('.xcworkspace'));
    const file = single(
      dir,
      workspace ? /\.xcworkspace$/ : /\.xcodeproj$/,
      'Xcode workspace or project',
    );
    const target = scheme || basename(file).replace(/\.(xcworkspace|xcodeproj)$/, '');
    const key = createHash('sha256')
      .update(resolve(file) + '\n' + target)
      .digest('hex')
      .slice(0, 24);
    const out = join(homedir(), '.screenlab', 'builds', key);
    await run('xcodebuild', [
      workspace ? '-workspace' : '-project',
      file,
      '-scheme',
      target,
      '-configuration',
      'Debug',
      '-destination',
      'platform=iOS Simulator,id=' + id,
      '-derivedDataPath',
      out,
      '-jobs',
      '2',
      'build',
    ]);
    return single(join(out, 'Build', 'Products', 'Debug-iphonesimulator'), /\.app$/, 'Simulator app');
  }
  if (!ios && (framework === 'Android' || rn)) {
    const dir = resolve(rn ? 'android' : '.');
    await run(join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'), [
      '-p',
      dir,
      '--max-workers=2',
      ':app:assembleDebug',
    ]);
    return single(join(dir, 'app/build/outputs/apk/debug'), /\.apk$/, 'debug APK');
  }
}
export function apkId(file, run) {
  const root = process.env.ANDROID_HOME;
  const tools = root && join(root, 'build-tools');
  const version =
    tools &&
    existsSync(tools) &&
    readdirSync(tools)
      .filter((v) => /^\d/.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
  if (!version)
    throw Error('Install Android build-tools or supply --app PACKAGE_ID alongside --install.');
  return run(join(tools, version, process.platform === 'win32' ? 'aapt.exe' : 'aapt'), [
    'dump',
    'badging',
    file,
  ]).then((text) => {
    const id = /package: name='([\w.]+)'/.exec(text)?.[1];
    if (!id) throw Error('Unable to identify the APK. Supply --app PACKAGE_ID.');
    return id;
  });
}
