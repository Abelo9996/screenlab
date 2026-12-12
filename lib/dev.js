import { setTimeout as wait } from 'node:timers/promises';

export function plan(platforms, options) {
  if (
    !platforms.length ||
    platforms.some((p) => !['web', 'android', 'ios'].includes(p)) ||
    new Set(platforms).size !== platforms.length
  )
    throw Error('Choose web, android or ios once each');
  const native = platforms.filter((p) => p !== 'web');
  if (native.length > 1 && options.install && !/\.app[\\/]?$/i.test(options.install))
    throw Error(
      'For both platforms use a Simulator .app with a synced Android project, or omit --install',
    );
  if (options['live-url'] && !native.length) throw Error('Use dev ios or dev android for --live-url');
  return { native, web: platforms.includes('web') };
}

// In a combined build --install and any matching app id identify the iOS artifact.
// Build Android from its own project so the two bundle identifiers can differ.
export function platformOptions(platform, platforms, options) {
  if (platforms.length > 1 && platform === 'android' && options.install) {
    const { install, app, ...android } = options;
    return android;
  }
  return options;
}

// Only an explicitly selected Screenlab AVD can be shut down. A serial can be
// reused between boot and stop, so check the name again before sending kill.
export async function stopDevices(owned, android, keep, shutdownAndroid, run) {
  const notes = [],
    errors = [];
  const devices = new Set(owned);
  if (shutdownAndroid && android) devices.add(android);
  if (!keep && android && !devices.has(android))
    notes.push(
      'Left an already running Android emulator open. To include it, use screenlab stop --shutdown-android while the lab is running.',
    );
  for (const id of devices) {
    if (keep) {
      notes.push('Kept ' + id);
      continue;
    }
    try {
      if (!/^emulator-\d+$/.test(id)) {
        await run('xcrun', ['simctl', 'shutdown', id]);
        continue;
      }
      const listed = async () =>
        (await run('adb', ['devices'])).split(/\r?\n/).some((line) => line.split(/\s/)[0] === id);
      if (!(await listed())) continue;
      const name = (await run('adb', ['-s', id, 'emu', 'avd', 'name'])).split(/\r?\n/)[0];
      if (name !== 'Screenlab') throw Error('Refusing to close another AVD: ' + id);
      await run('adb', ['-s', id, 'emu', 'kill']);
      for (let i = 0; i < 40 && (await listed()); i++) await wait(500);
      if (await listed()) throw Error('Still listed by adb after shutdown: ' + id);
    } catch (e) {
      errors.push(e.message);
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  return notes;
}
