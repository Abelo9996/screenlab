import { existsSync } from 'node:fs';
import { availableParallelism, loadavg, homedir, cpus } from 'node:os';
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export function checkCount(count, allow) {
  if (count > 1 && !allow)
    throw Error(
      'Screenlab manages one device by default. Choose iOS or Android, or start with --allow-multiple on a capable host.',
    );
}

export function pressure({ average = loadavg()[0], cores = availableParallelism() } = {}) {
  return { average, cores, overloaded: average >= 2 * cores };
}
export async function checkLoad(load) {
  const { average, cores, overloaded } = pressure(load);
  if (overloaded)
    throw Error(
      'Host load ' +
        average.toFixed(1) +
        ' on ' +
        cores +
        ' cores. Boot refused. Wait for load to fall or use web.',
    );
  if (!load && process.platform === 'win32') {
    const sample = () =>
      cpus().reduce(
        ([idle, total], { times }) => [
          idle + times.idle,
          total + Object.values(times).reduce((a, b) => a + b, 0),
        ],
        [0, 0],
      );
    const [idle, total] = sample();
    await wait(500);
    const [end, all] = sample();
    if (all > total && end - idle < 0.1 * (all - total))
      throw Error('Host CPU above 90%. Boot refused. Wait or use web.');
  }
}

// Hold the inventory check and boot in one critical section across CLI and preview processes.
export async function exclusiveBoot(start, root = join(homedir(), '.screenlab')) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const file = join(root, 'boot.lock');
  const lock = await open(file, 'wx', 0o600).catch((e) => {
    if (e.code !== 'EEXIST') throw e;
    throw Error(
      'Another Screenlab boot may be running. Check devices and the PID in ~/.screenlab/boot.lock before removing a stale lock.',
    );
  });
  try {
    await lock.writeFile(String(process.pid));
    return await start();
  } finally {
    await lock.close();
    await rm(file, { force: true });
  }
}

export function iphones(list) {
  return Object.entries(list.devices).flatMap(([key, devices]) => {
    const version =
      list.runtimes?.find((r) => r.identifier === key)?.version ||
      key.split('iOS-')[1]?.replaceAll('-', '.');
    return devices.map((d) => ({
      id: d.udid,
      name: d.name,
      state: d.state,
      model:
        list.devicetypes?.find((t) => t.identifier === d.deviceTypeIdentifier)?.name ||
        d.deviceTypeIdentifier?.split('.').pop().replaceAll('-', ' ') ||
        'unknown',
      os: version && key.includes('.iOS-') ? 'iOS ' + version : key.split('.').pop(),
    }));
  });
}
export async function androidIdentity(run, id) {
  const property = (key) =>
    run('adb', ['-s', id, 'shell', 'getprop', key], { timeout: 6000 }).catch(() => '');
  const model = await property('ro.product.model');
  const version = await property('ro.build.version.release');
  return { id, model: model || 'unknown', os: 'Android ' + (version || 'unknown') };
}
export async function inventory(platform, run, options) {
  const host = options.host ?? process.platform;
  let list;
  if (platform === 'ios' || host === 'darwin') {
    try {
      list = JSON.parse(await run('xcrun', ['simctl', 'list', '--json'], { timeout: 20000 }));
    } catch (e) {
      if (
        platform === 'ios' ||
        !(e.code === 'ENOENT' || /unable to find utility "simctl"/i.test(e.message))
      )
        throw e;
    }
  }
  const phones = list
    ? iphones(list).filter((d) => ['Booted', 'Booting', 'Shutting Down'].includes(d.state))
    : [];
  let android = '';
  try {
    android = await run('adb', ['devices'], { timeout: 12000 });
  } catch (e) {
    if (platform === 'android' || e.code !== 'ENOENT') throw e;
  }
  const emulators = Array.from(android.matchAll(/^(emulator-\d+)\s+(\S+)/gm), ([, id, state]) => ({
    id,
    state,
  }));
  let existing;
  if (platform === 'ios')
    existing = phones.find(
      (d) => d.name === 'Screenlab' && d.state === 'Booted' && d.os.startsWith('iOS '),
    );
  else
    for (const d of emulators) {
      if (
        d.state === 'device' &&
        (await run('adb', ['-s', d.id, 'emu', 'avd', 'name'])).split(/\r?\n/)[0] === 'Screenlab'
      ) {
        existing = d;
        break;
      }
    }
  const others = [...phones, ...emulators].filter((d) => d !== existing);
  if (
    others.length &&
    (!options['allow-multiple'] ||
      others.some((d) => ['Booting', 'Shutting Down', 'offline'].includes(d.state)))
  ) {
    throw Error(
      'Device already running or starting: ' +
        others.map((d) => (d.model ? d.model + ' (' + d.os + ')' : d.id)).join(', ') +
        '. Screenlab manages startup. Stop it first or attach with --native. Use --allow-multiple only for intentional overlap.',
    );
  }
  if (
    platform === 'android' &&
    existing &&
    (await run('adb', ['-s', existing.id, 'shell', 'getprop', 'sys.boot_completed'], {
      timeout: 6000,
    })) !== '1'
  ) {
    throw Error(
      'The Screenlab emulator is still starting. Wait for Android to finish booting and retry.',
    );
  }
  if (!existing) await checkLoad(options.load);
  return { list, existing };
}

export function graphicsMode(request, host = process.platform, hasGPU = existsSync('/dev/dri')) {
  if (request && !['host', 'software', 'auto'].includes(request))
    throw Error('Choose --graphics host, software or auto.');
  return request ?? (host === 'linux' && !hasGPU ? 'auto' : 'host');
}
